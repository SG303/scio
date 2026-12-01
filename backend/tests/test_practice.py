"""Practice mode (read-only rounds) and problem cards ("needs attention")."""

from datetime import timedelta

import pytest
from fastapi import HTTPException
from sqlalchemy import func, select
from sqlalchemy.ext.asyncio import async_sessionmaker, create_async_engine

from app import models
from app.database import Base
from app.routers import flashcards
from app.services.practice import LEECH_LAPSES
from app.services.spaced_repetition import utc_now
from app.services.study_day import to_utc


@pytest.fixture
async def db():
    engine = create_async_engine("sqlite+aiosqlite:///:memory:")
    factory = async_sessionmaker(engine, expire_on_commit=False)
    async with engine.begin() as conn:
        await conn.run_sync(Base.metadata.create_all)
    try:
        async with factory() as session:
            yield session
    finally:
        await engine.dispose()


async def _deck(db, title="Biology") -> models.FlashcardDeck:
    deck = models.FlashcardDeck(title=title)
    db.add(deck)
    await db.flush()
    return deck


async def _card(db, deck, front, state="review", due_in_days=1, interval=3, lapses=0):
    card = models.Flashcard(
        deck_id=deck.id,
        front=front,
        back="B",
        state=state,
        interval_days=interval,
        next_review_at=None if state == "new" else to_utc(utc_now() + timedelta(days=due_in_days)),
    )
    db.add(card)
    await db.flush()
    db.add_all(
        models.FlashcardReview(card_id=card.id, rating=1, state_before="review")
        for _ in range(lapses)
    )
    await db.flush()
    return card


async def _practice(db, deck_ids, filter="all", days=7):
    return await flashcards.get_practice_cards(deck_ids=deck_ids, filter=filter, days=days, db=db)


async def test_weak_cards_are_learning_or_forgotten_twice(db):
    deck = await _deck(db)
    await _card(db, deck, "new", state="new")
    await _card(db, deck, "learning", state="learning")
    await _card(db, deck, "relearning", state="relearning")
    await _card(db, deck, "two lapses", lapses=2)
    await _card(db, deck, "one lapse", lapses=1)
    await db.commit()

    round_ = await _practice(db, [deck.id], "weak")

    assert [c.front for c in round_.cards] == ["learning", "relearning", "two lapses"]
    assert all(c.interval_previews is None for c in round_.cards)


async def test_due_soon_uses_the_day_window_and_skips_new_cards(db):
    deck = await _deck(db)
    await _card(db, deck, "overdue", due_in_days=-2)
    await _card(db, deck, "in 3 days", due_in_days=3)
    await _card(db, deck, "in 10 days", due_in_days=10)
    await _card(db, deck, "new", state="new")
    await db.commit()

    week = await _practice(db, [deck.id], "due_soon")
    fortnight = await _practice(db, [deck.id], "due_soon", days=14)
    counts = await flashcards.get_practice_counts(deck_ids=[deck.id], days=7, db=db)

    assert [c.front for c in week.cards] == ["overdue", "in 3 days"]
    assert [c.front for c in fortnight.cards] == ["overdue", "in 3 days", "in 10 days"]
    assert (counts.all, counts.weak, counts.due_soon, counts.days) == (4, 0, 2, 7)


async def test_practice_writes_nothing(db):
    deck = await _deck(db)
    await _card(db, deck, "a", state="learning", due_in_days=-1)
    await _card(db, deck, "b", lapses=3)
    await _card(db, deck, "c", state="new")
    await db.commit()

    async def snapshot():
        cards = (await db.execute(select(models.Flashcard).order_by(models.Flashcard.id))).scalars()
        rows = [
            (c.state, c.interval_days, c.easiness_factor, c.next_review_at, c.last_reviewed_at)
            for c in cards
        ]
        reviews = await db.scalar(select(func.count(models.FlashcardReview.id)))
        sessions = await db.scalar(select(func.count(models.StudySession.id)))
        return rows, reviews, sessions

    before = await snapshot()
    await flashcards.get_practice_counts(deck_ids=[deck.id], days=7, db=db)
    for practice_filter in ("all", "weak", "due_soon"):
        await _practice(db, [deck.id], practice_filter)

    assert not db.new and not db.dirty and not db.deleted
    db.expire_all()
    assert await snapshot() == before


async def test_mixed_practice_names_each_cards_deck(db):
    biology = await _deck(db, "Biology")
    chemistry = await _deck(db, "Chemistry")
    await _card(db, biology, "cell")
    await _card(db, chemistry, "atom")
    await db.commit()

    mixed = await _practice(db, [chemistry.id, biology.id, biology.id])
    single = await _practice(db, [biology.id])

    assert mixed.deck_ids == [biology.id, chemistry.id]
    assert {(c.front, c.deck_title) for c in mixed.cards} == {
        ("cell", "Biology"),
        ("atom", "Chemistry"),
    }
    assert [c.deck_title for c in single.cards] == [None]


async def test_unknown_deck_is_404(db):
    deck = await _deck(db)
    await db.commit()

    with pytest.raises(HTTPException) as err:
        await _practice(db, [deck.id, deck.id + 99])
    assert err.value.status_code == 404


async def test_only_again_on_a_review_card_counts_as_lapse(db):
    deck = await _deck(db)
    card = await _card(db, deck, "card", lapses=LEECH_LAPSES - 1)
    # Again on a new or relearning card and Hard on a review card are no lapses
    db.add_all(
        [
            models.FlashcardReview(card_id=card.id, rating=1, state_before="new"),
            models.FlashcardReview(card_id=card.id, rating=1, state_before="relearning"),
            models.FlashcardReview(card_id=card.id, rating=2, state_before="review"),
        ]
    )
    await db.commit()

    (listed,) = await flashcards.list_cards(deck.id, db=db)

    assert listed.lapses == LEECH_LAPSES - 1
    assert listed.needs_attention is False


async def test_problem_cards_are_flagged_until_they_are_stable_again(db):
    deck = await _deck(db)
    await _card(
        db, deck, "struggling", state="relearning", due_in_days=-1, interval=2, lapses=LEECH_LAPSES
    )
    await _card(db, deck, "stable again", interval=21, lapses=LEECH_LAPSES + 2)
    await _card(db, deck, "fine", lapses=1)
    await db.commit()

    listed = {c.front: c for c in await flashcards.list_cards(deck.id, db=db)}
    queue = await flashcards.get_study_cards(deck.id, session_id=None, db=db)

    assert listed["struggling"].needs_attention is True
    assert listed["stable again"].needs_attention is False
    assert listed["stable again"].lapses == LEECH_LAPSES + 2
    assert listed["fine"].needs_attention is False
    # The due relearning card carries the flag into the study view
    assert [(c.front, c.lapses, c.needs_attention) for c in queue.cards] == [
        ("struggling", LEECH_LAPSES, True)
    ]
