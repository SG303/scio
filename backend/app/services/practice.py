"""
Practice mode and problem cards ("needs attention").

Practice is read-only: it picks cards of one or more decks for a round that
changes nothing (no card, review or session writes). Problem cards are
derived from the review log, so neither feature needs a new column. The
reasons are in docs/architecture.md ("Practice mode and problem cards").
"""

from collections.abc import Iterable
from datetime import datetime, timedelta
from typing import Literal

from sqlalchemy import and_, func, select
from sqlalchemy.ext.asyncio import AsyncSession

from app.models import Flashcard, FlashcardReview
from app.services.study_day import as_utc, study_day, study_day_start

PracticeFilter = Literal["all", "weak", "due_soon"]

# A lapse is Again on a card in review (Again while relearning is not counted
# again). This many lapses make a card "weak" for practice ...
WEAK_LAPSES = 2
# ... and this many flag it as a problem card that probably needs rewording
LEECH_LAPSES = 4
# Same threshold as "mastered" in the stats: a problem card that climbs back
# to this interval is no longer flagged (an edit cannot reset the count,
# cards store no edit time)
MASTERED_INTERVAL_DAYS = 21


async def lapse_counts(
    db: AsyncSession,
    *,
    card_ids: Iterable[int] | None = None,
    deck_ids: Iterable[int] | None = None,
) -> dict[int, int]:
    """Lapses per card from the review log (cards without lapses are missing)."""
    query = (
        select(FlashcardReview.card_id, func.count(FlashcardReview.id))
        .where(and_(FlashcardReview.state_before == "review", FlashcardReview.rating == 1))
        .group_by(FlashcardReview.card_id)
    )
    if card_ids is not None:
        query = query.where(FlashcardReview.card_id.in_(list(card_ids)))
    if deck_ids is not None:
        query = query.join(Flashcard, Flashcard.id == FlashcardReview.card_id).where(
            Flashcard.deck_id.in_(list(deck_ids))
        )
    result = await db.execute(query)
    return dict(result.all())


def needs_attention(card: Flashcard, lapses: int) -> bool:
    """Problem card: forgotten often and not stable again yet."""
    stable = card.state == "review" and (card.interval_days or 0) >= MASTERED_INTERVAL_DAYS
    return lapses >= LEECH_LAPSES and not stable


def is_weak(card: Flashcard, lapses: int) -> bool:
    """Still being learned, or forgotten at least WEAK_LAPSES times."""
    if card.state == "new":
        return False
    return card.state in ("learning", "relearning") or lapses >= WEAK_LAPSES


def due_soon_cutoff(now: datetime, days: int) -> datetime:
    """Start of the study day `days` days from today (cards due before it)."""
    return study_day_start(study_day(now) + timedelta(days=days))


def is_due_soon(card: Flashcard, cutoff: datetime) -> bool:
    """Seen before and due by the cutoff (overdue cards included)."""
    if card.state == "new" or card.next_review_at is None:
        return False
    return as_utc(card.next_review_at) <= cutoff


async def practice_cards(
    db: AsyncSession, deck_ids: list[int], now: datetime, days: int
) -> tuple[dict[int, int], dict[PracticeFilter, list[Flashcard]]]:
    """Lapses per card and the cards of every filter, ordered by id.

    Read-only: nothing is written or flushed.
    """
    result = await db.execute(
        select(Flashcard).where(Flashcard.deck_id.in_(deck_ids)).order_by(Flashcard.id)
    )
    cards = list(result.scalars().all())
    lapses = await lapse_counts(db, deck_ids=deck_ids)
    cutoff = due_soon_cutoff(now, days)
    by_filter: dict[PracticeFilter, list[Flashcard]] = {
        "all": cards,
        "weak": [c for c in cards if is_weak(c, lapses.get(c.id, 0))],
        "due_soon": [c for c in cards if is_due_soon(c, cutoff)],
    }
    return lapses, by_filter
