"""
Spaced repetition scheduling (SM-2 variant with Anki-style learning steps).

Cards move through the states new -> learning -> review, and on a lapse
review -> relearning -> review. Learning and relearning use fixed minute
steps; review cards use day intervals driven by the easiness factor (EF).
The reasons for every rule are in docs/architecture.md ("Scheduling").

Rating Scale:
- 1 (Again): Complete failure, card needs to be relearned
- 2 (Hard): Correct but with difficulty
- 3 (Good): Correct with some effort
- 4 (Easy): Perfect recall with no hesitation
"""

import hashlib
import json
from datetime import date, datetime, timedelta, timezone

from sqlalchemy import and_, func, select
from sqlalchemy.ext.asyncio import AsyncSession

from app.models import Flashcard, FlashcardDeck, FlashcardReview, StudySession
from app.services.study_day import (
    as_utc,
    study_day,
    study_day_start,
    study_days_between,
    to_utc,
)

# Steps in minutes for new cards (learning) and for lapsed cards (relearning)
LEARNING_STEPS = [1, 10]
RELEARNING_STEPS = [10]
# Hard on the first learning step: between the first and second step
FIRST_STEP_HARD_MINUTES = 6
# Hard while relearning: 1.5x the relearning step
RELEARNING_HARD_MINUTES = 15

# First review intervals in days after graduating from learning
GRADUATING_INTERVAL = 1
EASY_INTERVAL = 4
# Review cards: fixed intervals when the current interval is still <= 1 day
SECOND_HARD_INTERVAL = 2
SECOND_GOOD_INTERVAL = 6

# EF bounds and per-rating changes (review state only)
MIN_EF = 1.3
MAX_EF = 3.0
DEFAULT_EF = 2.5
EF_AGAIN_PENALTY = 0.20
EF_HARD_PENALTY = 0.15
EF_EASY_BONUS = 0.15

HARD_MULTIPLIER = 1.2
EASY_MULTIPLIER = 1.3
# After a lapse the card keeps this share of its interval as the target for
# returning to review
LAPSE_INTERVAL_FACTOR = 0.25
# Share of the overdue days that counts towards the next interval
OVERDUE_WEIGHT = {2: 0.25, 3: 0.5, 4: 1.0}

# P4.2: daily review goal for the dashboard streak widget (initially fixed;
# making it user-configurable is a later roadmap item)
DAILY_GOAL_REVIEWS = 30


def utc_now() -> datetime:
    """Return current UTC time (timezone-aware)."""
    return datetime.now(timezone.utc)


def _clamp_ef(ef: float) -> float:
    return max(MIN_EF, min(MAX_EF, ef))


def _overdue_days(interval_days: int, last_reviewed_at: datetime | None, now: datetime) -> int:
    """Study days a review card is past its interval (0 if not overdue)."""
    if interval_days <= 1 or last_reviewed_at is None:
        return 0
    elapsed_days = study_days_between(as_utc(last_reviewed_at), now)
    return max(0, elapsed_days - interval_days)


def _review_intervals(
    easiness_factor: float, interval_days: int, overdue: int
) -> tuple[int, int, int]:
    """Day intervals for Hard, Good and Easy on a review card (strictly rising)."""
    easy_ef = _clamp_ef(easiness_factor + EF_EASY_BONUS)
    base_hard = interval_days + OVERDUE_WEIGHT[2] * overdue
    base_good = interval_days + OVERDUE_WEIGHT[3] * overdue
    base_easy = interval_days + OVERDUE_WEIGHT[4] * overdue

    if interval_days <= 1:
        hard = SECOND_HARD_INTERVAL
        good = SECOND_GOOD_INTERVAL
    else:
        hard = max(interval_days, round(base_hard * HARD_MULTIPLIER))
        # interval + 1 keeps a card at EF 1.3 and 1 day from never growing
        good = max(interval_days + 1, round(base_good * easiness_factor))
    # Hard stays below Good (e.g. interval 3, EF 1.3: Hard 4 -> 3, Good 4)
    hard = min(hard, good - 1)
    easy = max(good + 1, round(base_easy * easy_ef * EASY_MULTIPLIER))
    return hard, good, easy


def calculate_next_review(
    state: str,
    easiness_factor: float,
    interval_days: int,
    repetitions: int,
    learning_step: int,
    rating: int,
    *,
    now: datetime,
    last_reviewed_at: datetime | None = None,
) -> tuple[str, float, int, int, int, datetime]:
    """
    Calculate the next review parameters for one rating.

    Args:
        state: Current card state ('new', 'learning', 'review', 'relearning')
        easiness_factor: Current EF value
        interval_days: Current interval in days (relearning: the target
            interval for returning to review)
        repetitions: Number of consecutive successful reviews
        learning_step: Current step in learning phase
        rating: User's rating (1-4)
        now: Reference time (aware); the caller picks it once per request so
            previews and the saved rating agree
        last_reviewed_at: Time of the previous rating, for the overdue bonus

    Returns:
        Tuple of (new_state, new_ef, new_interval, new_repetitions, new_learning_step, next_review_at)
    """
    now = to_utc(now)
    ef = easiness_factor if easiness_factor is not None else DEFAULT_EF
    interval = max(0, interval_days or 0)
    reps = repetitions or 0

    def in_minutes(minutes: int) -> datetime:
        return now + timedelta(minutes=minutes)

    def in_days(days: int) -> datetime:
        # Due at the start of the target study day (04:00 local), not at
        # the time of day of this rating
        return study_day_start(study_day(now) + timedelta(days=days))

    if state == "review":
        if rating == 1:  # Lapse: relearn, keep a shorter target interval
            new_interval = max(1, round(interval * LAPSE_INTERVAL_FACTOR))
            return (
                "relearning",
                _clamp_ef(ef - EF_AGAIN_PENALTY),
                new_interval,
                0,
                0,
                in_minutes(RELEARNING_STEPS[0]),
            )
        overdue = _overdue_days(interval, last_reviewed_at, now)
        hard, good, easy = _review_intervals(_clamp_ef(ef), interval, overdue)
        if rating == 2:
            new_ef, new_interval = _clamp_ef(ef - EF_HARD_PENALTY), hard
        elif rating == 3:
            new_ef, new_interval = _clamp_ef(ef), good
        else:
            new_ef, new_interval = _clamp_ef(ef + EF_EASY_BONUS), easy
        return ("review", new_ef, new_interval, reps + 1, 0, in_days(new_interval))

    if state == "relearning":
        # One relearning step; the EF was already lowered by the lapse
        if rating == 1:
            return ("relearning", ef, interval, 0, 0, in_minutes(RELEARNING_STEPS[0]))
        if rating == 2:
            return ("relearning", ef, interval, 0, 0, in_minutes(RELEARNING_HARD_MINUTES))
        # max(1, ...) also catches old cards that lapsed with interval 0
        new_interval = max(1, interval) + (1 if rating == 4 else 0)
        return ("review", ef, new_interval, 1, 0, in_days(new_interval))

    # new / learning
    step = min(max(learning_step or 0, 0), len(LEARNING_STEPS) - 1)
    if rating == 1:
        return ("learning", ef, interval, 0, 0, in_minutes(LEARNING_STEPS[0]))
    if rating == 2:
        minutes = FIRST_STEP_HARD_MINUTES if step == 0 else LEARNING_STEPS[step]
        return ("learning", ef, interval, 0, step, in_minutes(minutes))
    if rating == 3 and step + 1 < len(LEARNING_STEPS):
        return ("learning", ef, interval, 0, step + 1, in_minutes(LEARNING_STEPS[step + 1]))
    new_interval = EASY_INTERVAL if rating == 4 else GRADUATING_INTERVAL
    return ("review", ef, new_interval, 1, 0, in_days(new_interval))


def preview_intervals(card: Flashcard, now: datetime) -> dict[int, dict]:
    """What each rating 1-4 would do to the card, from calculate_next_review."""
    previews = {}
    for rating in (1, 2, 3, 4):
        state, _, interval, _, _, next_review = calculate_next_review(
            state=card.state,
            easiness_factor=card.easiness_factor,
            interval_days=card.interval_days,
            repetitions=card.repetitions,
            learning_step=card.learning_step,
            rating=rating,
            now=now,
            last_reviewed_at=card.last_reviewed_at,
        )
        minutes = None
        if state != "review":
            minutes = round((next_review - to_utc(now)).total_seconds() / 60)
        previews[rating] = {
            "state": state,
            "interval_days": interval,
            "next_review_at": next_review,
            "interval_minutes": minutes,
        }
    return previews


async def get_due_cards(
    db: AsyncSession, deck_id: int, limit: int | None = None
) -> list[Flashcard]:
    """
    Get cards that are due for review (next_review_at <= now).

    Args:
        db: Database session
        deck_id: ID of the deck
        limit: Maximum number of cards to return

    Returns:
        List of due Flashcard objects, ordered by due date (oldest first)
    """
    now = utc_now()

    query = (
        select(Flashcard)
        .where(
            and_(
                Flashcard.deck_id == deck_id,
                Flashcard.state.in_(["review", "relearning", "learning"]),
                Flashcard.next_review_at <= now,
            )
        )
        .order_by(Flashcard.next_review_at.asc())
    )

    if limit:
        query = query.limit(limit)

    result = await db.execute(query)
    return list(result.scalars().all())


def _daily_shuffle_key(card_id: int, day: date) -> str:
    """Pseudo-random but stable sort key: the same card keeps its position for
    the whole day (reload, resume, offline mirror), the next day gets a new mix.
    Independent of the other cards, so studying some cards does not reshuffle
    the rest."""
    return hashlib.sha256(f"{day.isoformat()}:{card_id}".encode()).hexdigest()


async def get_new_cards(
    db: AsyncSession, deck_id: int, limit: int, order: str = "created"
) -> list[Flashcard]:
    """
    Get new cards that haven't been studied yet.

    Args:
        db: Database session
        deck_id: ID of the deck
        limit: Maximum number of new cards to return
        order: "created" (oldest first) or "random" (shuffled once per day)

    Returns:
        List of new Flashcard objects
    """
    query = select(Flashcard).where(and_(Flashcard.deck_id == deck_id, Flashcard.state == "new"))

    if order == "random":
        result = await db.execute(query)
        today = study_day(utc_now())
        cards = sorted(result.scalars().all(), key=lambda c: _daily_shuffle_key(c.id, today))
        return cards[:limit]

    query = query.order_by(Flashcard.created_at.asc(), Flashcard.id.asc()).limit(limit)
    result = await db.execute(query)
    return list(result.scalars().all())


async def get_study_queue(
    db: AsyncSession,
    deck_id: int,
    new_cards_limit: int = 20,
    session_id: int | None = None,
    cards_studied_json: str | None = None,
    new_cards_reviewed_today: int = 0,
    study_date: date | None = None,
    new_card_order: str = "created",
) -> list[Flashcard]:
    """
    Build the study queue for a deck following this priority:
    1. Learning/relearning cards that are due (interleaved throughout)
    2. Review cards that are due (overdue first)
    3. New cards up to daily limit

    Supports session persistence for resume functionality.

    Args:
        db: Database session
        deck_id: ID of the deck
        new_cards_limit: Maximum number of new cards to include per day
        session_id: Optional session ID for resume tracking
        cards_studied_json: JSON array of card IDs already reviewed in this session
        new_cards_reviewed_today: Count of new cards already reviewed today
        study_date: Date of the study session (for daily limit reset)
        new_card_order: "created" (oldest first) or "random" (shuffled per day)

    Returns:
        List of Flashcard objects in study order
    """
    now = utc_now()
    today = study_day(now)

    cards_studied = set()
    if cards_studied_json:
        try:
            cards_studied = set(json.loads(cards_studied_json))
        except (json.JSONDecodeError, TypeError):
            cards_studied = set()

    is_new_day = study_date is None or study_date != today
    if is_new_day:
        remaining_new_quota = new_cards_limit
    else:
        remaining_new_quota = max(0, new_cards_limit - new_cards_reviewed_today)

    due_cards = await get_due_cards(db, deck_id)

    due_cards = [c for c in due_cards if c.id not in cards_studied]

    learning_cards = [c for c in due_cards if c.state in ("learning", "relearning")]
    review_cards = [c for c in due_cards if c.state == "review"]

    if remaining_new_quota > 0:
        new_cards = await get_new_cards(db, deck_id, remaining_new_quota, new_card_order)
        new_cards = [c for c in new_cards if c.id not in cards_studied]
    else:
        new_cards = []

    return _build_interleaved_queue(learning_cards, review_cards, new_cards)


def _build_interleaved_queue(
    learning_cards: list[Flashcard],
    review_cards: list[Flashcard],
    new_cards: list[Flashcard],
) -> list[Flashcard]:
    """
    Build study queue with learning cards interleaved.

    Anki-style: Learning cards appear more frequently,
    reviews and new cards are distributed throughout.

    Args:
        learning_cards: Cards in learning/relearning state
        review_cards: Cards in review state
        new_cards: New cards to introduce

    Returns:
        Interleaved list of cards for study
    """
    queue = []

    queue.extend(review_cards)

    queue.extend(new_cards)

    if learning_cards and queue:
        interval = max(1, len(queue) // (len(learning_cards) + 1))
        for i, card in enumerate(learning_cards):
            insert_pos = min((i + 1) * interval, len(queue))
            queue.insert(insert_pos, card)
    elif learning_cards:
        queue = learning_cards

    return queue


async def get_mixed_study_queue(
    db: AsyncSession,
    decks: list[FlashcardDeck],
    cards_studied_json: str | None = None,
) -> list[Flashcard]:
    """
    Build one study queue across several decks (mixed study session).

    Each deck keeps its own rules: due cards are taken as in a single-deck
    queue, new cards up to the deck's own remaining daily quota in the deck's
    own new-card order. Reviews and new cards of all decks are then mixed
    with the stable daily shuffle key (same order on reload and resume), and
    learning cards are interleaved as usual.

    Args:
        db: Database session
        decks: the selected decks
        cards_studied_json: JSON array of card IDs already reviewed in this session

    Returns:
        List of Flashcard objects in study order
    """
    cards_studied = _parse_card_ids(cards_studied_json)
    deck_ids = [deck.id for deck in decks]
    now = utc_now()
    today = study_day(now)

    result = await db.execute(
        select(Flashcard)
        .where(
            and_(
                Flashcard.deck_id.in_(deck_ids),
                Flashcard.state.in_(["review", "relearning", "learning"]),
                Flashcard.next_review_at <= now,
            )
        )
        .order_by(Flashcard.next_review_at.asc())
    )
    due_cards = [c for c in result.scalars().all() if c.id not in cards_studied]
    learning_cards = [c for c in due_cards if c.state in ("learning", "relearning")]
    review_cards = [c for c in due_cards if c.state == "review"]

    # New cards of all decks in one query; the per-deck order and quota are
    # applied in Python (the "random" order loads all new cards anyway)
    introduced = await new_cards_introduced_today(db, deck_ids)
    result = await db.execute(
        select(Flashcard)
        .where(and_(Flashcard.deck_id.in_(deck_ids), Flashcard.state == "new"))
        .order_by(Flashcard.created_at.asc(), Flashcard.id.asc())
    )
    new_by_deck: dict[int, list[Flashcard]] = {}
    for card in result.scalars().all():
        new_by_deck.setdefault(card.deck_id, []).append(card)

    new_cards: list[Flashcard] = []
    for deck in decks:
        quota = remaining_new_quota(
            deck.new_cards_per_day, introduced.get(deck.id, 0), today, today
        )
        candidates = new_by_deck.get(deck.id, [])
        if deck.new_card_order == "random":
            candidates = sorted(candidates, key=lambda c: _daily_shuffle_key(c.id, today))
        new_cards.extend(c for c in candidates[:quota] if c.id not in cards_studied)

    def mix(cards: list[Flashcard]) -> list[Flashcard]:
        return sorted(cards, key=lambda c: _daily_shuffle_key(c.id, today))

    return _build_interleaved_queue(learning_cards, mix(review_cards), mix(new_cards))


def _parse_card_ids(cards_studied_json: str | None) -> set[int]:
    """Card IDs stored in a session's cards_studied_json (empty if invalid)."""
    if not cards_studied_json:
        return set()
    try:
        return set(json.loads(cards_studied_json))
    except (json.JSONDecodeError, TypeError):
        return set()


async def get_incomplete_session(
    db: AsyncSession, deck_id: int | None, deck_ids: list[int] | None = None
) -> StudySession | None:
    """
    Get the most recent incomplete session for a deck from today.

    Sessions without any rated cards (empty cards_studied_json) are ignored:
    they are leftovers from accidental starts or immediate exits, not
    sessions worth resuming. This makes old ghost sessions disappear
    automatically (P2.1).

    Args:
        db: Database session
        deck_id: ID of the deck (ignored when deck_ids is given)
        deck_ids: for a mixed session, the exact set of selected decks

    Returns:
        StudySession if an incomplete session with at least one rated card
        exists, None otherwise
    """
    today_start = study_day_start(study_day(utc_now()))

    query = (
        select(StudySession)
        .where(
            and_(
                StudySession.deck_id.is_(None)
                if deck_ids is not None
                else StudySession.deck_id == deck_id,
                StudySession.completed_at.is_(None),
                StudySession.started_at >= today_start,
            )
        )
        .order_by(StudySession.started_at.desc())
    )
    if deck_ids is None:
        query = query.limit(10)
    result = await db.execute(query)

    for session in result.scalars():
        if deck_ids is not None and sorted(session.deck_ids or []) != sorted(deck_ids):
            continue
        if _has_rated_cards(session):
            return session

    return None


def _has_rated_cards(session: StudySession) -> bool:
    """True if the session has at least one rated card recorded."""
    if not session.cards_studied_json:
        return False
    try:
        cards = json.loads(session.cards_studied_json)
    except (json.JSONDecodeError, TypeError):
        return False
    return bool(cards)


async def get_deck_stats(db: AsyncSession, deck_id: int) -> dict:
    """
    Get statistics for a deck.

    Args:
        db: Database session
        deck_id: ID of the deck

    Returns:
        Dictionary with deck statistics
    """
    now = utc_now()

    # Get deck
    result = await db.execute(select(FlashcardDeck).where(FlashcardDeck.id == deck_id))
    deck = result.scalar_one_or_none()

    if not deck:
        return {}

    # B15/P6.3: SQL aggregates instead of loading every card row
    # Count cards by state
    result = await db.execute(
        select(Flashcard.state, func.count(Flashcard.id))
        .where(Flashcard.deck_id == deck_id)
        .group_by(Flashcard.state)
    )
    counts_by_state = dict(result.all())

    total = sum(counts_by_state.values())
    new_count = counts_by_state.get("new", 0)
    learning_count = counts_by_state.get("learning", 0) + counts_by_state.get("relearning", 0)
    review_count = counts_by_state.get("review", 0)

    # Count due cards
    result = await db.execute(
        select(func.count(Flashcard.id)).where(
            and_(
                Flashcard.deck_id == deck_id,
                Flashcard.state != "new",
                Flashcard.next_review_at <= now,
            )
        )
    )
    due_count = result.scalar_one()

    # Cards due today including new cards up to the remaining daily quota
    # P4.3: subtract the new cards already introduced today (deck-wide), so
    # the number matches what a fresh study queue would actually deliver
    new_reviewed_today = (await new_cards_introduced_today(db, [deck_id])).get(deck_id, 0)
    # Cards introduced today are already out of new_count: only the daily quota shrinks
    new_today = min(new_count, max(0, deck.new_cards_per_day - new_reviewed_today))
    due_today = due_count + new_today

    # Count mastered cards (review state with an interval of 3+ weeks)
    result = await db.execute(
        select(func.count(Flashcard.id)).where(
            and_(
                Flashcard.deck_id == deck_id,
                Flashcard.state == "review",
                Flashcard.interval_days >= 21,  # At least 3 weeks interval
            )
        )
    )
    mastered_count = result.scalar_one()

    return {
        "total_cards": total,
        "new_cards": new_count,
        "learning_cards": learning_count,
        "review_cards": review_count,
        "due_today": due_today,
        "due_reviews": due_count,
        "new_available": new_today,
        "mastered_cards": mastered_count,
    }


async def get_global_stats(db: AsyncSession) -> dict:
    """
    Get global flashcard statistics across all decks.

    Args:
        db: Database session

    Returns:
        Dictionary with global statistics
    """
    now = utc_now()

    # B15/P6.3: SQL aggregates instead of loading every card row
    # Total cards due across all decks
    result = await db.execute(
        select(func.count(Flashcard.id)).where(
            and_(Flashcard.state != "new", Flashcard.next_review_at <= now)
        )
    )
    due_reviews = result.scalar_one()

    # Get all decks with their new card limits
    result = await db.execute(select(FlashcardDeck))
    decks = result.scalars().all()

    # New cards per deck in one aggregated query
    result = await db.execute(
        select(Flashcard.deck_id, func.count(Flashcard.id))
        .where(Flashcard.state == "new")
        .group_by(Flashcard.deck_id)
    )
    new_by_deck = dict(result.all())

    # P4.3: new cards already introduced today, all decks in one query
    new_reviewed_by_deck = await new_cards_introduced_today(db)

    total_new_available = 0
    for deck in decks:
        new_in_deck = new_by_deck.get(deck.id, 0)
        # P4.3: remaining quota subtracts the new cards already introduced
        # today across this deck's sessions
        new_reviewed_today = new_reviewed_by_deck.get(deck.id, 0)
        total_new_available += min(new_in_deck, max(0, deck.new_cards_per_day - new_reviewed_today))

    total_due = due_reviews + total_new_available

    # Count total cards
    result = await db.execute(select(func.count(Flashcard.id)))
    total_cards = result.scalar_one()

    return {
        "total_decks": len(decks),
        "total_cards": total_cards,
        "due_today": total_due,
        "due_reviews": due_reviews,
        "new_available": total_new_available,
    }


# ============== Streaks (P4.2) ==============


async def new_cards_introduced_today(
    db: AsyncSession, deck_ids: list[int] | None = None
) -> dict[int, int]:
    """
    P4.3: new cards already introduced today, per deck. Counted from the
    review log (every first rating of a new card, Again included: the card
    is no longer new afterwards), so single-deck sessions, mixed sessions
    and offline-replayed ratings all share one daily limit per deck.

    Args:
        db: Database session
        deck_ids: restrict to these decks (None = all decks)

    Returns:
        Mapping deck_id -> number of new cards introduced today
    """
    today_start = study_day_start(study_day(utc_now()))
    query = (
        select(Flashcard.deck_id, func.count(func.distinct(FlashcardReview.card_id)))
        .join(Flashcard, Flashcard.id == FlashcardReview.card_id)
        .where(
            and_(
                FlashcardReview.state_before == "new",
                FlashcardReview.reviewed_at >= today_start,
            )
        )
        .group_by(Flashcard.deck_id)
    )
    if deck_ids is not None:
        query = query.where(Flashcard.deck_id.in_(deck_ids))
    result = await db.execute(query)
    return dict(result.all())


def compute_streak(
    reviews_by_day: dict,
    today: date,
) -> tuple[int, int]:
    """
    Compute current and longest study streak from daily review counts.

    A day counts towards a streak if at least one review happened. The
    current streak tolerates "today not studied yet": it counts down from
    today if today has reviews, otherwise from yesterday — so a streak is
    still alive in the evening before the first review of the day.

    Args:
        reviews_by_day: mapping of date -> number of reviews
        today: the reference date (usually the current date)

    Returns:
        Tuple of (current_streak, longest_streak)
    """
    days = {day for day, count in reviews_by_day.items() if count > 0}

    # Current streak: count consecutive days ending today (or yesterday)
    cursor = today if today in days else today - timedelta(days=1)
    current = 0
    while cursor in days:
        current += 1
        cursor -= timedelta(days=1)

    # Longest streak: longest run of consecutive days overall
    longest = 0
    run = 0
    for day in sorted(days):
        run = run + 1 if (day - timedelta(days=1)) in days else 1
        longest = max(longest, run)

    return current, longest


def remaining_new_quota(
    new_cards_limit: int,
    new_cards_reviewed_today: int,
    study_date: date | None,
    today: date,
) -> int:
    """
    P4.3: remaining new-card quota for a deck on a given day. The counter
    is deck-wide (summed over all of the day's sessions by the caller), so
    several sessions on one day share one daily limit.

    Args:
        new_cards_limit: deck's new_cards_per_day
        new_cards_reviewed_today: new cards already introduced today (deck-wide)
        study_date: the day the counter was last touched (None = untouched)
        today: the reference date

    Returns:
        Remaining new cards allowed today
    """
    if study_date is None or study_date != today:
        return new_cards_limit
    return max(0, new_cards_limit - new_cards_reviewed_today)


async def reviews_per_study_day(db: AsyncSession, since: datetime | None = None) -> dict:
    """
    Number of ratings per study day, from the review log.

    SQL counts per UTC hour (strftime over the stored UTC text); Python folds
    the hours into local study days. This is exact for time zones with
    whole-hour offsets (the usual case; not e.g. India's +05:30).

    Args:
        db: Database session
        since: only ratings at or after this moment (None = all)

    Returns:
        Mapping study day (date) -> number of ratings
    """
    hour = func.strftime("%Y-%m-%d %H", FlashcardReview.reviewed_at).label("hour")
    query = select(hour, func.count(FlashcardReview.id)).group_by(hour)
    if since is not None:
        query = query.where(FlashcardReview.reviewed_at >= to_utc(since))
    result = await db.execute(query)

    by_day: dict = {}
    for hour_text, count in result.all():
        if hour_text is None:
            continue
        hour_start = datetime.strptime(hour_text, "%Y-%m-%d %H").replace(tzinfo=timezone.utc)
        day = study_day(hour_start)
        by_day[day] = by_day.get(day, 0) + count
    return by_day


async def get_streak_stats(db: AsyncSession) -> dict:
    """
    P4.2: streak and daily-goal stats from the review log, so every rating
    counts on its study day (also ratings outside a session, ratings of
    unfinished sessions and offline-replayed ratings).

    Args:
        db: Database session

    Returns:
        Dictionary with current_streak, longest_streak, reviews_today
        and daily_goal
    """
    reviews_by_day = await reviews_per_study_day(db)
    today = study_day(utc_now())
    current, longest = compute_streak(reviews_by_day, today)

    return {
        "current_streak": current,
        "longest_streak": longest,
        "reviews_today": reviews_by_day.get(today, 0),
        "daily_goal": DAILY_GOAL_REVIEWS,
    }
