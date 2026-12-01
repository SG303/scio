"""Idempotent ratings (client_review_id), offline replay times and the study
queue order. No AI calls; every test uses its own database."""

import asyncio
import sqlite3
from datetime import datetime, timedelta, timezone

import pytest
from fastapi import HTTPException
from sqlalchemy import func, select
from sqlalchemy.ext.asyncio import async_sessionmaker, create_async_engine

from app import models
from app.database import Base
from app.migrations.add_review_idempotency import INDEX_NAME, migrate
from app.routers import flashcards
from app.schemas.flashcard import ReviewSubmit, StudySessionComplete, StudySessionCreate
from app.services import spaced_repetition
from app.services.spaced_repetition import clamp_reviewed_at
from app.services.study_day import as_utc

NOW = datetime(2026, 12, 1, 12, 0, tzinfo=timezone.utc)


@pytest.fixture
async def factory(tmp_path):
    # A file database, so concurrent requests use separate connections
    engine = create_async_engine(f"sqlite+aiosqlite:///{tmp_path / 'scio.db'}")
    async with engine.begin() as conn:
        await conn.run_sync(Base.metadata.create_all)
    try:
        yield async_sessionmaker(engine, expire_on_commit=False)
    finally:
        await engine.dispose()


@pytest.fixture(autouse=True)
def frozen_now(monkeypatch):
    monkeypatch.setattr(flashcards, "utc_now", lambda: NOW)
    monkeypatch.setattr(spaced_repetition, "utc_now", lambda: NOW)


async def _card(factory, **fields) -> int:
    async with factory() as db:
        deck = models.FlashcardDeck(title="Deck")
        card = models.Flashcard(deck=deck, front="Q", back="A", **fields)
        db.add(card)
        await db.commit()
        return card.id


async def _review_count(factory) -> int:
    async with factory() as db:
        return (await db.execute(select(func.count(models.FlashcardReview.id)))).scalar_one()


async def _rate(factory, card_id, rating, **fields):
    async with factory() as db:
        return await flashcards.submit_review(
            card_id, ReviewSubmit(rating=rating, **fields), session_id=None, db=db
        )


class TestClientReviewId:
    async def test_repeat_is_stored_once_and_returns_current_state(self, factory):
        card_id = await _card(factory)
        first = await _rate(factory, card_id, 3, client_review_id="rating-0001")
        again = await _rate(factory, card_id, 3, client_review_id="rating-0001")

        assert first.duplicate is False
        assert again.duplicate is True
        assert (again.new_state, again.interval_days) == (first.new_state, first.interval_days)
        assert again.next_review_at == first.next_review_at
        assert await _review_count(factory) == 1

    async def test_repeat_after_the_session_was_completed_is_still_a_duplicate(self, factory):
        card_id = await _card(factory)
        async with factory() as db:
            deck_id = (await db.get(models.Flashcard, card_id)).deck_id
            session = await flashcards.start_session(StudySessionCreate(deck_id=deck_id), db=db)
            await flashcards.submit_review(
                card_id, ReviewSubmit(rating=3, client_review_id="rating-0002"), session.id, db=db
            )
            await flashcards.complete_session(
                session.id, StudySessionComplete(total_time_ms=1), db=db
            )
            # Without the id this would be "session already completed" (400)
            replay = await flashcards.submit_review(
                card_id, ReviewSubmit(rating=3, client_review_id="rating-0002"), session.id, db=db
            )
        assert replay.duplicate is True
        assert await _review_count(factory) == 1

    async def test_same_id_for_another_card_is_a_conflict(self, factory):
        first = await _card(factory)
        second = await _card(factory)
        await _rate(factory, first, 3, client_review_id="rating-0003")
        with pytest.raises(HTTPException) as exc:
            await _rate(factory, second, 3, client_review_id="rating-0003")
        assert exc.value.status_code == 409
        assert await _review_count(factory) == 1

    async def test_race_after_the_precheck_is_answered_as_duplicate(self, factory, monkeypatch):
        """Two requests pass the duplicate check at the same time: the unique
        index rejects the second insert, which is rolled back."""
        card_id = await _card(factory)
        await _rate(factory, card_id, 1, client_review_id="rating-0004")

        real_lookup = flashcards._review_by_client_id
        calls = []

        async def miss_first_lookup(db, client_review_id):
            calls.append(client_review_id)
            return None if len(calls) == 1 else await real_lookup(db, client_review_id)

        monkeypatch.setattr(flashcards, "_review_by_client_id", miss_first_lookup)
        replay = await _rate(factory, card_id, 1, client_review_id="rating-0004")

        assert replay.duplicate is True
        assert replay.new_state == "learning"
        assert await _review_count(factory) == 1
        async with factory() as db:
            card = await db.get(models.Flashcard, card_id)
            assert card.learning_step == 0  # the second Again was not applied

    async def test_concurrent_requests_store_one_rating(self, factory):
        card_id = await _card(factory)
        results = await asyncio.gather(
            *(_rate(factory, card_id, 3, client_review_id="rating-0005") for _ in range(3))
        )
        assert sum(not r.duplicate for r in results) == 1
        assert await _review_count(factory) == 1
        async with factory() as db:
            assert (await db.get(models.Flashcard, card_id)).learning_step == 1

    async def test_ratings_without_id_are_still_stored_each_time(self, factory):
        card_id = await _card(factory)
        await _rate(factory, card_id, 1)
        await _rate(factory, card_id, 1)
        assert await _review_count(factory) == 2

    @pytest.mark.parametrize("bad", ["short", "has space here", "x" * 65])
    def test_invalid_ids_are_rejected(self, bad):
        with pytest.raises(ValueError):
            ReviewSubmit(rating=3, client_review_id=bad)


class TestReviewedAt:
    def test_clamped_to_now_and_thirty_days_back(self):
        assert clamp_reviewed_at(None, None, NOW) == NOW
        assert clamp_reviewed_at(NOW + timedelta(hours=1), None, NOW) == NOW
        assert clamp_reviewed_at(NOW - timedelta(days=90), None, NOW) == NOW - timedelta(days=30)
        five_min = NOW - timedelta(minutes=5)
        assert clamp_reviewed_at(five_min, None, NOW) == five_min

    def test_never_before_the_previous_rating(self):
        last = (NOW - timedelta(hours=2)).replace(tzinfo=None)  # naive, as SQLite returns it
        assert clamp_reviewed_at(NOW - timedelta(days=1), last, NOW) == as_utc(last)
        # A previous rating "in the future" (clock skew) still yields now at most
        future_last = (NOW + timedelta(hours=1)).replace(tzinfo=None)
        assert clamp_reviewed_at(NOW - timedelta(days=1), future_last, NOW) == NOW

    async def test_offline_replay_is_scheduled_from_when_it_was_rated(self, factory):
        card_id = await _card(factory)
        rated_at = NOW - timedelta(minutes=5)
        response = await _rate(factory, card_id, 1, reviewed_at=rated_at)
        assert as_utc(response.next_review_at) == rated_at + timedelta(minutes=1)
        async with factory() as db:
            review = (await db.execute(select(models.FlashcardReview))).scalar_one()
            assert as_utc(review.reviewed_at) == rated_at
        # Previews for the next rating still start from the real time
        assert response.interval_previews[1].next_review_at == NOW + timedelta(minutes=1)

    async def test_offline_again_then_live_good_keeps_the_lapse(self, factory):
        """Replayed in order, an offline Again on a review card is not lost
        when the card is then rated Good live."""
        card_id = await _card(
            factory,
            state="review",
            interval_days=20,
            repetitions=4,
            easiness_factor=2.5,
            next_review_at=NOW - timedelta(days=1),
            last_reviewed_at=NOW - timedelta(days=21),
        )
        await _rate(
            factory,
            card_id,
            1,
            client_review_id="offline-again1",
            reviewed_at=NOW - timedelta(minutes=20),
        )
        live = await _rate(factory, card_id, 3, client_review_id="live-good-0001")

        assert live.new_state == "review"
        assert live.interval_days == 5  # quarter of 20: the lapse target, not 20 * EF
        async with factory() as db:
            card = await db.get(models.Flashcard, card_id)
            assert card.easiness_factor == pytest.approx(2.3)
            assert await _review_count(factory) == 2


class TestStudyQueueOrder:
    async def test_due_learning_then_reviews_then_new(self, factory):
        async with factory() as db:
            deck = models.FlashcardDeck(title="Order")
            past = NOW - timedelta(hours=1)
            db.add_all(
                [
                    models.Flashcard(deck=deck, front="new", back="B", state="new"),
                    models.Flashcard(
                        deck=deck, front="review", back="B", state="review", next_review_at=past
                    ),
                    models.Flashcard(
                        deck=deck, front="learning", back="B", state="learning", next_review_at=past
                    ),
                    models.Flashcard(
                        deck=deck,
                        front="later",
                        back="B",
                        state="learning",
                        next_review_at=NOW + timedelta(days=1),
                    ),
                ]
            )
            await db.commit()
            queue = await flashcards.get_study_cards(deck.id, session_id=None, db=db)
        assert [c.front for c in queue.cards] == ["learning", "review", "new"]

    async def test_card_rated_in_this_session_comes_back_when_due(self, factory, monkeypatch):
        card_id = await _card(factory)
        async with factory() as db:
            deck_id = (await db.get(models.Flashcard, card_id)).deck_id
            session = await flashcards.start_session(StudySessionCreate(deck_id=deck_id), db=db)
            await flashcards.submit_review(card_id, ReviewSubmit(rating=1), session.id, db=db)
        # Two minutes later the 1-minute step is due: resuming shows it again
        monkeypatch.setattr(
            "app.services.spaced_repetition.utc_now", lambda: NOW + timedelta(minutes=2)
        )
        async with factory() as db:
            resumed = await flashcards.get_study_cards(deck_id, session_id=session.id, db=db)
        assert [c.id for c in resumed.cards] == [card_id]


def test_migration_adds_the_column_and_unique_index_once(tmp_path):
    path = tmp_path / "old.db"
    conn = sqlite3.connect(path)
    conn.execute("CREATE TABLE flashcard_reviews (id INTEGER PRIMARY KEY, card_id INTEGER)")
    conn.execute("INSERT INTO flashcard_reviews (card_id) VALUES (1), (2)")
    conn.commit()
    conn.close()

    migrate(str(path))
    migrate(str(path))  # idempotent

    conn = sqlite3.connect(path)
    try:
        assert conn.execute("SELECT client_review_id FROM flashcard_reviews").fetchall() == [
            (None,),
            (None,),
        ]
        index = conn.execute("PRAGMA index_list(flashcard_reviews)").fetchall()
        assert any(row[1] == INDEX_NAME and row[2] == 1 for row in index)
        conn.execute("UPDATE flashcard_reviews SET client_review_id = 'same-id-01' WHERE id = 1")
        with pytest.raises(sqlite3.IntegrityError):
            conn.execute(
                "UPDATE flashcard_reviews SET client_review_id = 'same-id-01' WHERE id = 2"
            )
    finally:
        conn.close()


def test_orm_uses_the_migration_index_name():
    indexes = {index.name for index in models.FlashcardReview.__table__.indexes}
    assert INDEX_NAME in indexes
