"""Regressions for the project review; no production data or AI calls."""

from datetime import datetime, timedelta, timezone
from urllib.parse import quote
from zoneinfo import ZoneInfo

import pytest
from fastapi import HTTPException
from sqlalchemy import select
from sqlalchemy.ext.asyncio import async_sessionmaker, create_async_engine

from app import models
from app.database import Base
from app.routers import flashcards, lectures, subjects
from app.schemas.flashcard import ReviewSubmit
from app.schemas.lecture import LectureFormatRequest
from app.services import spaced_repetition, study_day


@pytest.fixture
async def database():
    engine = create_async_engine("sqlite+aiosqlite:///:memory:")
    factory = async_sessionmaker(engine, expire_on_commit=False)
    async with engine.begin() as conn:
        await conn.run_sync(Base.metadata.create_all)
    try:
        yield factory
    finally:
        await engine.dispose()


@pytest.mark.parametrize("change", ["content", "title", "delete"])
async def test_formatting_cannot_overwrite_a_concurrent_save(database, monkeypatch, change):
    async with database() as db:
        model = models.AIModel(name="Mock", openrouter_id="mock")
        subject = models.Subject(title="Subject", ai_model=model)
        lecture = models.Lecture(subject=subject, title="Title", content="Before")
        db.add(lecture)
        await db.commit()
        lecture_id = lecture.id

    async def concurrent_save(source, model_id):
        async with database() as db:
            current = await db.get(models.Lecture, lecture_id)
            if change == "delete":
                await db.delete(current)
            else:
                setattr(current, change, "Newer notes")
            await db.commit()
        return "Formatted old notes"

    monkeypatch.setattr(lectures, "format_lecture", concurrent_save)
    async with database() as db:
        with pytest.raises(HTTPException) as error:
            await lectures.format_lecture_notes(lecture_id, LectureFormatRequest(), db)
        assert error.value.status_code == 409
    async with database() as db:
        current = await db.get(models.Lecture, lecture_id)
        if change == "delete":
            assert current is None
        else:
            assert getattr(current, change) == "Newer notes"
            assert current.original_content is None


async def test_subject_cascade_clears_sources_in_other_decks(database):
    async with database() as db:
        model = models.AIModel(name="Mock", openrouter_id="mock")
        subject = models.Subject(title="Subject")
        config = models.TestConfig(title="Test", ai_model=model, subject=subject, document_ids=[])
        test = models.Test(config=config, total_questions=1)
        question = models.Question(
            test=test, question_number=1, question_text="Q", choices=[], correct_answer=0
        )
        db.add(question)
        await db.flush()
        deck = models.FlashcardDeck(title="Independent deck")
        card = models.Flashcard(deck=deck, front="Q", back="A", source_question_id=question.id)
        db.add(card)
        await db.commit()
        await subjects.delete_subject(subject.id, cascade=True, db=db)
        await db.refresh(card)
        assert card.source_question_id is None
        assert (await db.execute(select(models.Question))).scalars().all() == []


@pytest.mark.parametrize("format", ["csv", "apkg"])
async def test_export_accepts_unicode_titles(database, format):
    async with database() as db:
        deck = models.FlashcardDeck(title="数学 Łódź")
        db.add(models.Flashcard(deck=deck, front="Question", back="Answer"))
        await db.commit()
        response = await flashcards.export_deck(deck.id, format=format, db=db)
        header = response.headers["content-disposition"]
        assert "filename*=UTF-8''" + quote(deck.title, safe="") + "." + format in header
        header.encode("ascii")
        assert response.body


@pytest.mark.parametrize("rating", [1, 3])
async def test_daily_new_card_limit_resets_at_the_study_day_rollover(database, monkeypatch, rating):
    """The quota comes from the review log and resets at 04:00 local time,
    not at midnight UTC; Again on a new card counts too."""
    monkeypatch.setattr(study_day, "study_timezone", lambda: ZoneInfo("Europe/Zurich"))
    # 23:30 in Zurich (22:30 UTC)
    rated_at = datetime(2026, 11, 30, 22, 30, tzinfo=timezone.utc)
    monkeypatch.setattr(flashcards, "utc_now", lambda: rated_at)
    async with database() as db:
        deck = models.FlashcardDeck(title="Daily limit")
        card = models.Flashcard(deck=deck, front="Q", back="A")
        db.add(card)
        await db.commit()
        await flashcards.submit_review(card.id, ReviewSubmit(rating=rating), session_id=None, db=db)

        async def introduced_at(utc_moment):
            monkeypatch.setattr(spaced_repetition, "utc_now", lambda: utc_moment)
            return (await spaced_repetition.new_cards_introduced_today(db)).get(deck.id, 0)

        # After midnight UTC and local midnight, still the same study day
        assert await introduced_at(datetime(2026, 12, 1, 1, 30, tzinfo=timezone.utc)) == 1
        # 04:00 in Zurich (03:00 UTC): a new study day with the full quota
        assert await introduced_at(datetime(2026, 12, 1, 2, 59, tzinfo=timezone.utc)) == 1
        assert await introduced_at(datetime(2026, 12, 1, 3, 0, tzinfo=timezone.utc)) == 0


@pytest.mark.parametrize("rating", [1, 2, 3, 4])
async def test_queue_previews_match_the_saved_review(database, monkeypatch, rating):
    """The button preview shows exactly what the rating then stores."""
    now = models.utc_now().replace(microsecond=0)
    monkeypatch.setattr(flashcards, "utc_now", lambda: now)
    async with database() as db:
        deck = models.FlashcardDeck(title="Previews")
        card = models.Flashcard(
            deck=deck,
            front="Q",
            back="A",
            state="review",
            interval_days=10,
            repetitions=3,
            next_review_at=now - timedelta(days=5),
            last_reviewed_at=now - timedelta(days=15),
        )
        db.add(card)
        await db.commit()

        queue = await flashcards.get_study_cards(deck.id, session_id=None, db=db)
        preview = queue.cards[0].interval_previews[rating]
        response = await flashcards.submit_review(
            card.id, ReviewSubmit(rating=rating), session_id=None, db=db
        )

        assert response.new_state == preview.state
        assert response.interval_days == preview.interval_days
        assert response.next_review_at.replace(tzinfo=None) == preview.next_review_at.replace(
            tzinfo=None
        )
        # Previews for the next rating start from the new state
        assert set(response.interval_previews) == {1, 2, 3, 4}
        if response.new_state == "relearning":
            assert response.interval_previews[3].state == "review"
            assert response.interval_previews[1].interval_minutes == 10
