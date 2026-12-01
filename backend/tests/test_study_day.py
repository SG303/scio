"""Study days: local calendar days from 04:00, from the TZ setting.

Covers the time zone fallback, the rollover hour, summer/winter time and the
UTC round trip through SQLite, plus the review-log based streak and stats.
"""

import logging
from datetime import date, datetime, timedelta, timezone
from zoneinfo import ZoneInfo

import pytest
from sqlalchemy import select
from sqlalchemy.ext.asyncio import async_sessionmaker, create_async_engine

from app import models
from app.database import Base
from app.routers import flashcards
from app.services import spaced_repetition, study_day
from app.services.spaced_repetition import calculate_next_review, get_streak_stats
from app.services.study_day import (
    as_utc,
    resolve_timezone,
    study_day_start,
    to_utc,
)

ZURICH = ZoneInfo("Europe/Zurich")


def utc(*args):
    return datetime(*args, tzinfo=timezone.utc)


@pytest.fixture
def zurich(monkeypatch):
    monkeypatch.setattr(study_day, "study_timezone", lambda: ZURICH)


@pytest.fixture
async def db():
    engine = create_async_engine("sqlite+aiosqlite:///:memory:")
    async with engine.begin() as conn:
        await conn.run_sync(Base.metadata.create_all)
    async with async_sessionmaker(engine, expire_on_commit=False)() as session:
        yield session
    await engine.dispose()


def freeze(monkeypatch, moment):
    monkeypatch.setattr(spaced_repetition, "utc_now", lambda: moment)
    monkeypatch.setattr(flashcards, "utc_now", lambda: moment)


class TestTimezoneSetting:
    def test_valid_names(self):
        assert resolve_timezone("Europe/Zurich") == ZURICH
        assert resolve_timezone(":Europe/Zurich") == ZURICH  # POSIX TZ form

    def test_empty_means_utc(self):
        assert resolve_timezone("") is timezone.utc

    def test_invalid_name_warns_and_falls_back_to_utc(self, caplog):
        with caplog.at_level(logging.WARNING):
            assert resolve_timezone("Mars/Olympus") is timezone.utc
            assert resolve_timezone("../../etc/passwd") is timezone.utc
            assert resolve_timezone("a" * 300) is timezone.utc
            assert resolve_timezone("Europe") is timezone.utc
        assert "Mars/Olympus" in caplog.text


class TestStudyDay:
    def test_day_starts_at_four_local_time(self, zurich):
        # 03:59 and 04:00 in Zurich summer time (UTC+2)
        assert study_day.study_day(utc(2026, 7, 1, 1, 59)) == date(2026, 6, 30)
        assert study_day.study_day(utc(2026, 7, 1, 2, 0)) == date(2026, 7, 1)

    def test_naive_values_count_as_utc(self, zurich):
        assert study_day.study_day(datetime(2026, 7, 1, 2, 0)) == date(2026, 7, 1)

    @pytest.mark.parametrize(
        "day,expected_utc",
        [
            (date(2026, 3, 28), utc(2026, 3, 28, 3, 0)),  # winter time, UTC+1
            (date(2026, 3, 29), utc(2026, 3, 29, 2, 0)),  # summer time starts at 02:00
            (date(2026, 10, 24), utc(2026, 10, 24, 2, 0)),  # summer time, UTC+2
            (date(2026, 10, 25), utc(2026, 10, 25, 3, 0)),  # winter time starts at 03:00
        ],
    )
    def test_start_is_four_local_across_dst(self, zurich, day, expected_utc):
        start = study_day_start(day)
        assert start == expected_utc
        assert start.astimezone(ZURICH).hour == 4

    def test_utc_study_days(self):
        assert study_day.study_day(utc(2026, 7, 1, 3, 59)) == date(2026, 6, 30)
        assert study_day_start(date(2026, 7, 1)) == utc(2026, 7, 1, 4, 0)


class TestScheduling:
    def test_day_interval_due_at_four_local_on_target_day(self, zurich):
        # Good on the last learning step at 22:00 local the evening before
        # summer time starts: due 04:00 local (02:00 UTC) the next day
        now = utc(2026, 3, 28, 21, 0)
        state, _, interval, _, _, due = calculate_next_review("learning", 2.5, 0, 0, 1, 3, now=now)
        assert (state, interval) == ("review", 1)
        assert due == utc(2026, 3, 29, 2, 0)

    def test_late_night_rating_belongs_to_the_previous_study_day(self, zurich):
        # 01:30 local on 1 Dec is still the 30 Nov study day: 1 day -> 1 Dec 04:00
        now = utc(2026, 12, 1, 0, 30)
        due = calculate_next_review("learning", 2.5, 0, 0, 1, 3, now=now)[5]
        assert due == utc(2026, 12, 1, 3, 0)

    def test_minute_steps_stay_exact(self, zurich):
        now = utc(2026, 3, 29, 0, 55)  # just before the summer time jump
        due = calculate_next_review("new", 2.5, 0, 0, 0, 1, now=now)[5]
        assert due - now == timedelta(minutes=1)

    def test_overdue_is_counted_in_study_days(self, zurich):
        # Reviewed 10 Nov 23:30 local (study day 10 Nov), interval 10; now
        # 25 Nov 01:00 local (study day 24 Nov): 14 study days, 4 overdue
        last = datetime(2026, 11, 10, 22, 30)  # naive UTC, as SQLite returns it
        now = utc(2026, 11, 25, 0, 0)
        interval = calculate_next_review(
            "review", 2.5, 10, 3, 0, 3, now=now, last_reviewed_at=last
        )[2]
        assert interval == round((10 + 0.5 * 4) * 2.5)


class TestSqliteRoundTrip:
    @pytest.mark.parametrize("day", [date(2026, 3, 29), date(2026, 10, 25), date(2026, 7, 1)])
    async def test_stored_four_oclock_reads_back_as_the_same_utc_moment(self, db, zurich, day):
        due = study_day_start(day)
        deck = models.FlashcardDeck(title="Round trip")
        # Written in local time: to_utc must store the UTC moment
        card = models.Flashcard(
            deck=deck,
            front="Q",
            back="A",
            state="review",
            next_review_at=to_utc(due.astimezone(ZURICH)),
        )
        db.add(card)
        await db.commit()
        db.expire_all()

        stored = (await db.execute(select(models.Flashcard.next_review_at))).scalar_one()
        assert stored.tzinfo is None
        assert as_utc(stored) == due
        assert as_utc(stored).astimezone(ZURICH).hour == 4

        due_before = await db.execute(
            select(models.Flashcard.id).where(
                models.Flashcard.next_review_at <= due - timedelta(seconds=1)
            )
        )
        due_at = await db.execute(
            select(models.Flashcard.id).where(models.Flashcard.next_review_at <= due)
        )
        assert due_before.all() == []
        assert len(due_at.all()) == 1


async def _log(db, card, moment, rating=3, state_before="review"):
    db.add(
        models.FlashcardReview(
            card_id=card.id, rating=rating, state_before=state_before, reviewed_at=moment
        )
    )


class TestReviewLogStats:
    async def test_streak_counts_every_rating_on_its_study_day(self, db, zurich, monkeypatch):
        deck = models.FlashcardDeck(title="Streak")
        card = models.Flashcard(deck=deck, front="Q", back="A")
        db.add(card)
        await db.flush()
        # 28 Nov 23:30 and 29 Nov 01:30 local are both the 28 Nov study day;
        # no session involved (e.g. offline replay)
        await _log(db, card, utc(2026, 11, 28, 22, 30))
        await _log(db, card, utc(2026, 11, 29, 0, 30))
        await _log(db, card, utc(2026, 11, 29, 8, 0))
        await _log(db, card, utc(2026, 11, 30, 9, 0))
        await _log(db, card, utc(2026, 11, 30, 10, 0))
        await db.commit()

        freeze(monkeypatch, utc(2026, 11, 30, 20, 0))
        stats = await get_streak_stats(db)
        assert stats["current_streak"] == 3
        assert stats["reviews_today"] == 2

        by_day = await spaced_repetition.reviews_per_study_day(db)
        assert by_day == {date(2026, 11, 28): 2, date(2026, 11, 29): 1, date(2026, 11, 30): 2}

    async def test_analytics_reviews_per_day_use_study_days(self, db, zurich, monkeypatch):
        deck = models.FlashcardDeck(title="Stats")
        card = models.Flashcard(deck=deck, front="Q", back="A")
        db.add(card)
        await db.flush()
        await _log(db, card, utc(2026, 11, 29, 0, 30))  # 01:30 local -> 28 Nov
        await _log(db, card, utc(2026, 11, 30, 9, 0))
        await db.commit()

        freeze(monkeypatch, utc(2026, 11, 30, 20, 0))
        analytics = await flashcards.get_flashcard_analytics(db=db)
        counts = {p.date: p.reviews for p in analytics.reviews_per_day}
        assert len(counts) == 14
        assert counts["2026-11-28"] == 1
        assert counts["2026-11-29"] == 0
        assert counts["2026-11-30"] == 1
