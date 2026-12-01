"""
Flashcard API Router.

Implements all endpoints for flashcard deck management, card operations,
study sessions, and spaced repetition functionality.
"""

import csv
import io
import json
import logging
import re
from datetime import datetime, timedelta, timezone
from urllib.parse import quote

import genanki
from fastapi import APIRouter, Depends, File, HTTPException, Query, Response, UploadFile
from sqlalchemy import and_, func, select
from sqlalchemy.exc import IntegrityError
from sqlalchemy.ext.asyncio import AsyncSession
from sqlalchemy.orm import selectinload

from app.database import get_db
from app.models import (
    AIModel,
    Document,
    Flashcard,
    FlashcardDeck,
    FlashcardReview,
    StudySession,
    Subject,
    Test,
    TestConfig,
)
from app.routers.settings import get_verification_model
from app.schemas.flashcard import (
    CardExplanationRequest,
    CardExplanationResponse,
    CardFollowUpRequest,
    CardFollowUpResponse,
    CreateAndGenerateDeckRequest,
    CreateAndGenerateDeckResponse,
    CreateFromTestRequest,
    CreateFromTestResponse,
    DeckAnswerTime,
    DeckStats,
    FlashcardAnalytics,
    FlashcardCreate,
    FlashcardDeckCreate,
    FlashcardDeckResponse,
    FlashcardDeckUpdate,
    FlashcardDeckWithStats,
    FlashcardResponse,
    FlashcardStudyResponse,
    FlashcardUpdate,
    GenerateFlashcardsRequest,
    GenerateFlashcardsResponse,
    GlobalStats,
    ImportCardsResult,
    PracticeCounts,
    PracticeResponse,
    ReviewResponse,
    ReviewsPerDay,
    ReviewSubmit,
    StreakResponse,
    StudyQueueResponse,
    StudySessionComplete,
    StudySessionCreate,
    StudySessionResponse,
    SubjectScorePoint,
    SubjectScoreSeries,
)
from app.services.card_explainer import (
    ai_error_message,
    answer_followup,
    explain_card,
    model_context_length,
    pick_material,
)
from app.services.flashcard_generator import (
    create_flashcards_from_questions,
    filter_existing_cards,
    generate_flashcards,
)
from app.services.lecture_sources import load_lecture_sources
from app.services.practice import (
    PracticeFilter,
    lapse_counts,
    needs_attention,
    practice_cards,
)
from app.services.spaced_repetition import (
    calculate_next_review,
    clamp_reviewed_at,
    get_deck_stats,
    get_global_stats,
    get_incomplete_session,
    get_mixed_study_queue,
    get_streak_stats,
    get_study_queue,
    new_cards_introduced_today,
    preview_intervals,
    reviews_per_study_day,
    to_utc,
)
from app.services.study_day import study_day, study_day_start
from app.services.subject_materials import ensure_subject_exists, existing_subject_fronts

router = APIRouter(prefix="/api/flashcards", tags=["flashcards"])
logger = logging.getLogger(__name__)


def utc_now() -> datetime:
    """Return current UTC time (timezone-aware)."""
    return datetime.now(timezone.utc)


async def get_deck_stats_map(db: AsyncSession, decks: list[FlashcardDeck]) -> dict:
    """Batched variant of get_deck_stats for list endpoints.

    Computes the same per-deck statistics as get_deck_stats() with a
    constant number of GROUP BY queries over all decks, instead of four
    queries per deck (no N+1 — same pattern as get_global_stats).

    Args:
        db: Database session
        decks: deck ORM objects (their new_cards_per_day is needed for the
            daily new-card quota)

    Returns:
        Mapping deck_id -> stats dict with the same keys/values as the
        get_deck_stats() dict (including mastered_cards).
    """
    if not decks:
        return {}

    now = utc_now()
    deck_ids = [deck.id for deck in decks]

    # Card counts by deck and state — one query covers total/new/learning/review
    result = await db.execute(
        select(Flashcard.deck_id, Flashcard.state, func.count(Flashcard.id))
        .where(Flashcard.deck_id.in_(deck_ids))
        .group_by(Flashcard.deck_id, Flashcard.state)
    )
    counts_by_deck_state: dict = {}
    for deck_id, state, count in result.all():
        counts_by_deck_state.setdefault(deck_id, {})[state] = count

    # Count due cards per deck
    result = await db.execute(
        select(Flashcard.deck_id, func.count(Flashcard.id))
        .where(
            and_(
                Flashcard.deck_id.in_(deck_ids),
                Flashcard.state != "new",
                Flashcard.next_review_at <= now,
            )
        )
        .group_by(Flashcard.deck_id)
    )
    due_by_deck = dict(result.all())

    # Count mastered cards per deck
    result = await db.execute(
        select(Flashcard.deck_id, func.count(Flashcard.id))
        .where(
            and_(
                Flashcard.deck_id.in_(deck_ids),
                Flashcard.state == "review",
                Flashcard.interval_days >= 21,  # At least 3 weeks interval
            )
        )
        .group_by(Flashcard.deck_id)
    )
    mastered_by_deck = dict(result.all())

    # P4.3: new cards already introduced today (deck-wide), all decks at once
    new_reviewed_by_deck = await new_cards_introduced_today(db, deck_ids)

    stats_map = {}
    for deck in decks:
        counts_by_state = counts_by_deck_state.get(deck.id, {})
        total = sum(counts_by_state.values())
        new_count = counts_by_state.get("new", 0)
        learning_count = counts_by_state.get("learning", 0) + counts_by_state.get("relearning", 0)
        review_count = counts_by_state.get("review", 0)
        due_count = due_by_deck.get(deck.id, 0)
        new_reviewed_today = new_reviewed_by_deck.get(deck.id, 0)
        # Cards introduced today are no longer "new": they are already out of
        # new_count, so only the daily quota shrinks, never new_count itself
        new_today = min(new_count, max(0, deck.new_cards_per_day - new_reviewed_today))
        stats_map[deck.id] = {
            "total_cards": total,
            "new_cards": new_count,
            "learning_cards": learning_count,
            "review_cards": review_count,
            "due_today": due_count + new_today,
            "due_reviews": due_count,
            "new_available": new_today,
            "mastered_cards": mastered_by_deck.get(deck.id, 0),
        }
    return stats_map


def _study_card(
    card: Flashcard,
    lapses: dict[int, int],
    now: datetime | None,
    deck_title: str | None = None,
) -> FlashcardStudyResponse:
    """A card for the study or practice view; `now` None = no previews (practice)."""
    card_lapses = lapses.get(card.id, 0)
    return FlashcardStudyResponse(
        id=card.id,
        front=card.front,
        back=card.back,
        state=card.state,
        deck_title=deck_title,
        interval_previews=preview_intervals(card, now) if now is not None else None,
        lapses=card_lapses,
        needs_attention=needs_attention(card, card_lapses),
    )


# ============== Deck Endpoints ==============


@router.get("/decks", response_model=list[FlashcardDeckWithStats])
async def list_decks(db: AsyncSession = Depends(get_db)):
    """List all flashcard decks with statistics."""
    result = await db.execute(select(FlashcardDeck).order_by(FlashcardDeck.created_at.desc()))
    decks = result.scalars().all()

    # One batched stats computation for all decks (no per-deck queries)
    stats_map = await get_deck_stats_map(db, decks)

    response = []
    for deck in decks:
        stats = stats_map.get(deck.id, {})
        response.append(
            FlashcardDeckWithStats(
                id=deck.id,
                title=deck.title,
                description=deck.description,
                ai_model_id=deck.ai_model_id,
                document_ids=deck.document_ids,
                custom_prompt=deck.custom_prompt,
                language=deck.language,
                new_cards_per_day=deck.new_cards_per_day,
                new_card_order=deck.new_card_order,
                subject_id=deck.subject_id,
                created_at=deck.created_at,
                updated_at=deck.updated_at,
                total_cards=stats.get("total_cards", 0),
                new_cards=stats.get("new_cards", 0),
                due_cards=stats.get("due_today", 0),
                learning_cards=stats.get("learning_cards", 0),
                review_cards=stats.get("review_cards", 0),
                due_reviews=stats.get("due_reviews", 0),
                new_available=stats.get("new_available", 0),
            )
        )

    return response


@router.post("/decks", response_model=FlashcardDeckResponse)
async def create_deck(deck_data: FlashcardDeckCreate, db: AsyncSession = Depends(get_db)):
    """Create a new flashcard deck."""
    # Validate AI model if provided
    if deck_data.ai_model_id:
        result = await db.execute(select(AIModel).where(AIModel.id == deck_data.ai_model_id))
        ai_model = result.scalar_one_or_none()
        if not ai_model:
            raise HTTPException(status_code=404, detail="AI model not found")
        if not ai_model.is_enabled:
            raise HTTPException(status_code=400, detail="AI model is not enabled")

    # Validate documents if provided
    if deck_data.document_ids:
        result = await db.execute(
            select(Document.id).where(Document.id.in_(deck_data.document_ids))
        )
        found_ids = set(row[0] for row in result.fetchall())
        missing_ids = set(deck_data.document_ids) - found_ids
        if missing_ids:
            raise HTTPException(status_code=404, detail=f"Document(s) not found: {missing_ids}")

    await ensure_subject_exists(db, deck_data.subject_id)

    deck = FlashcardDeck(**deck_data.model_dump())
    db.add(deck)
    await db.commit()
    await db.refresh(deck)

    return deck


@router.get("/decks/{deck_id}", response_model=FlashcardDeckWithStats)
async def get_deck(deck_id: int, db: AsyncSession = Depends(get_db)):
    """Get a flashcard deck with statistics."""
    result = await db.execute(select(FlashcardDeck).where(FlashcardDeck.id == deck_id))
    deck = result.scalar_one_or_none()

    if not deck:
        raise HTTPException(status_code=404, detail="Deck not found")

    stats = await get_deck_stats(db, deck_id)

    return FlashcardDeckWithStats(
        id=deck.id,
        title=deck.title,
        description=deck.description,
        ai_model_id=deck.ai_model_id,
        document_ids=deck.document_ids,
        custom_prompt=deck.custom_prompt,
        language=deck.language,
        new_cards_per_day=deck.new_cards_per_day,
        new_card_order=deck.new_card_order,
        subject_id=deck.subject_id,
        created_at=deck.created_at,
        updated_at=deck.updated_at,
        due_reviews=stats.get("due_reviews", 0),
        new_available=stats.get("new_available", 0),
        total_cards=stats.get("total_cards", 0),
        new_cards=stats.get("new_cards", 0),
        due_cards=stats.get("due_today", 0),
        learning_cards=stats.get("learning_cards", 0),
        review_cards=stats.get("review_cards", 0),
    )


@router.put("/decks/{deck_id}", response_model=FlashcardDeckResponse)
async def update_deck(
    deck_id: int, deck_data: FlashcardDeckUpdate, db: AsyncSession = Depends(get_db)
):
    """Update a flashcard deck's settings."""
    result = await db.execute(select(FlashcardDeck).where(FlashcardDeck.id == deck_id))
    deck = result.scalar_one_or_none()

    if not deck:
        raise HTTPException(status_code=404, detail="Deck not found")

    update_data = deck_data.model_dump(exclude_unset=True)
    if "subject_id" in update_data:
        await ensure_subject_exists(db, update_data["subject_id"])
    for key, value in update_data.items():
        setattr(deck, key, value)

    await db.commit()
    await db.refresh(deck)

    return deck


@router.delete("/decks/{deck_id}")
async def delete_deck(deck_id: int, db: AsyncSession = Depends(get_db)):
    """Delete a flashcard deck and all its cards."""
    result = await db.execute(select(FlashcardDeck).where(FlashcardDeck.id == deck_id))
    deck = result.scalar_one_or_none()

    if not deck:
        raise HTTPException(status_code=404, detail="Deck not found")

    await db.delete(deck)
    await db.commit()

    return {"message": "Deck deleted successfully"}


# ============== Analytics (P6.3) ==============


@router.get("/analytics", response_model=FlashcardAnalytics)
async def get_flashcard_analytics(db: AsyncSession = Depends(get_db)):
    """P6.3: aggregated study numbers for the stats page.

    All values come from SQL COUNT/AVG/GROUP BY — no card or review
    objects are materialized.
    """
    # Reviews per study day for the last 14 study days (including today)
    days = 14
    first_day = study_day(utc_now()) - timedelta(days=days - 1)
    counts_by_day = await reviews_per_study_day(db, since=study_day_start(first_day))

    reviews_per_day = [
        ReviewsPerDay(
            date=(first_day + timedelta(days=i)).isoformat(),
            reviews=counts_by_day.get(first_day + timedelta(days=i), 0),
        )
        for i in range(days)
    ]

    # Card state distribution across all decks
    result = await db.execute(
        select(Flashcard.state, func.count(Flashcard.id)).group_by(Flashcard.state)
    )
    counts_by_state = dict(result.all())
    state_distribution = {
        "new": counts_by_state.get("new", 0),
        "learning": counts_by_state.get("learning", 0) + counts_by_state.get("relearning", 0),
        "review": counts_by_state.get("review", 0),
    }

    # Global average answer time
    result = await db.execute(
        select(func.avg(FlashcardReview.time_taken_ms)).where(
            FlashcardReview.time_taken_ms.isnot(None)
        )
    )
    avg_answer_time_ms = result.scalar_one()

    # Average answer time per deck
    result = await db.execute(
        select(
            FlashcardDeck.id,
            FlashcardDeck.title,
            func.avg(FlashcardReview.time_taken_ms),
            func.count(FlashcardReview.id),
        )
        .join(Flashcard, Flashcard.deck_id == FlashcardDeck.id)
        .join(FlashcardReview, FlashcardReview.card_id == Flashcard.id)
        .group_by(FlashcardDeck.id)
        .order_by(FlashcardDeck.title)
    )
    per_deck = [
        DeckAnswerTime(
            deck_id=deck_id,
            deck_title=title,
            avg_time_ms=round(avg_ms, 0) if avg_ms is not None else None,
            review_count=review_count,
        )
        for deck_id, title, avg_ms, review_count in result.all()
    ]

    # Completed test scores per subject (chronological)
    result = await db.execute(
        select(Subject.id, Subject.title, Test.id, Test.score, Test.completed_at)
        .join(TestConfig, Test.config_id == TestConfig.id)
        .join(Subject, TestConfig.subject_id == Subject.id)
        .where(and_(Test.status == "completed", Test.score.isnot(None)))
        .order_by(Subject.id, Test.completed_at)
    )
    series_by_subject: dict = {}
    for subject_id, subject_title, test_id, score, completed_at in result.all():
        series = series_by_subject.setdefault(
            subject_id,
            SubjectScoreSeries(subject_id=subject_id, subject_title=subject_title, points=[]),
        )
        series.points.append(
            SubjectScorePoint(
                test_id=test_id,
                date=(completed_at.date().isoformat() if completed_at else None),
                score=score,
            )
        )
    # drop subjects without usable dates
    subject_scores = [s for s in series_by_subject.values() if all(p.date for p in s.points)]

    return FlashcardAnalytics(
        reviews_per_day=reviews_per_day,
        state_distribution=state_distribution,
        avg_answer_time_ms=round(avg_answer_time_ms, 0) if avg_answer_time_ms is not None else None,
        per_deck=per_deck,
        subject_scores=subject_scores,
    )


# ============== Deck Export / Import (P6.1) ==============

# Stable Anki model for all Scio exports (id must be random-but-fixed)
_SCIO_ANKI_MODEL = genanki.Model(
    1607392319001,
    "Scio Basic",
    fields=[{"name": "Front"}, {"name": "Back"}],
    templates=[
        {
            "name": "Card 1",
            "qfmt": "{{Front}}",
            "afmt": '{{FrontSide}}<hr id="answer">{{Back}}',
        }
    ],
)


def _safe_filename(title: str) -> str:
    """Filesystem-safe name derived from a deck title."""
    safe = re.sub(r"[^\w\-. ]", "_", title).strip().rstrip(".")
    return safe or "deck"


@router.post("/decks/{deck_id}/export")
async def export_deck(
    deck_id: int,
    format: str = Query(..., pattern="^(apkg|csv)$"),
    db: AsyncSession = Depends(get_db),
):
    """P6.1: export a deck as Anki .apkg or CSV (front,back,state)."""
    result = await db.execute(select(FlashcardDeck).where(FlashcardDeck.id == deck_id))
    deck = result.scalar_one_or_none()
    if not deck:
        raise HTTPException(status_code=404, detail="Deck not found")

    result = await db.execute(
        select(Flashcard).where(Flashcard.deck_id == deck_id).order_by(Flashcard.id)
    )
    cards = result.scalars().all()

    filename = _safe_filename(deck.title)
    ascii_filename = filename.encode("ascii", "replace").decode().replace("?", "_")
    disposition = f"attachment; filename=\"{ascii_filename}.{{ext}}\"; filename*=UTF-8''{quote(filename, safe='')}.{{ext}}"

    if format == "apkg":
        anki_deck = genanki.Deck(2059400110 + deck_id, deck.title)
        for card in cards:
            anki_deck.add_note(genanki.Note(model=_SCIO_ANKI_MODEL, fields=[card.front, card.back]))
        buf = io.BytesIO()
        genanki.Package(anki_deck).write_to_file(buf)
        data = buf.getvalue()
        return Response(
            content=data,
            media_type="application/octet-stream",
            headers={"Content-Disposition": disposition.format(ext="apkg")},
        )

    # CSV export: same columns the import expects
    buf = io.StringIO()
    writer = csv.writer(buf)
    writer.writerow(["front", "back", "state"])
    for card in cards:
        writer.writerow([card.front, card.back, card.state])
    return Response(
        content=buf.getvalue().encode("utf-8"),
        media_type="text/csv; charset=utf-8",
        headers={"Content-Disposition": disposition.format(ext="csv")},
    )


@router.post("/decks/{deck_id}/import", response_model=ImportCardsResult)
async def import_cards(
    deck_id: int,
    file: UploadFile = File(...),
    db: AsyncSession = Depends(get_db),
):
    """P6.1: import cards from a CSV with the columns front,back,state.

    Cards are always imported as new (state column is ignored), rows
    without front and back are skipped.
    """
    result = await db.execute(select(FlashcardDeck).where(FlashcardDeck.id == deck_id))
    deck = result.scalar_one_or_none()
    if not deck:
        raise HTTPException(status_code=404, detail="Deck not found")

    content = await file.read()
    try:
        text = content.decode("utf-8-sig")
    except UnicodeDecodeError:
        raise HTTPException(status_code=400, detail="File must be UTF-8 encoded CSV")

    reader = csv.DictReader(io.StringIO(text))
    if not reader.fieldnames or "front" not in reader.fieldnames or "back" not in reader.fieldnames:
        raise HTTPException(status_code=400, detail="CSV must have the columns: front, back, state")

    cards_imported = 0
    rows_skipped = 0
    for row in reader:
        front = (row.get("front") or "").strip()
        back = (row.get("back") or "").strip()
        if not front or not back:
            rows_skipped += 1
            continue
        db.add(
            Flashcard(
                deck_id=deck_id,
                front=front,
                back=back,
                state="new",
                source_type="imported",
            )
        )
        cards_imported += 1

    if cards_imported:
        await db.commit()

    return ImportCardsResult(cards_imported=cards_imported, rows_skipped=rows_skipped)


# ============== Card Generation ==============


@router.post("/create-and-generate", response_model=CreateAndGenerateDeckResponse)
async def create_and_generate_deck(
    request: CreateAndGenerateDeckRequest, db: AsyncSession = Depends(get_db)
):
    """P5.2: create a deck and generate its first cards in one commit.

    The AI generation runs before anything is written, so a failed
    generation leaves no empty deck behind. With ``deck_id`` the cards are
    added to that deck instead (same order: read, AI call, one commit).
    """
    if not request.ai_model_id:
        raise HTTPException(status_code=400, detail="An AI model is required to generate cards")

    result = await db.execute(select(AIModel).where(AIModel.id == request.ai_model_id))
    ai_model = result.scalar_one_or_none()
    if not ai_model:
        raise HTTPException(status_code=404, detail="AI model not found")
    if not ai_model.is_enabled:
        raise HTTPException(status_code=400, detail="AI model is not enabled")

    documents = []
    if request.document_ids:
        result = await db.execute(select(Document).where(Document.id.in_(request.document_ids)))
        documents = list(result.scalars().all())
        found_ids = {d.id for d in documents}
        missing_ids = set(request.document_ids) - found_ids
        if missing_ids:
            raise HTTPException(status_code=404, detail=f"Document(s) not found: {missing_ids}")

    target_deck = None
    if request.deck_id is not None:
        target_deck = await db.get(FlashcardDeck, request.deck_id)
        if target_deck is None:
            raise HTTPException(status_code=404, detail="Deck not found")
        # An existing deck keeps its own subject
        subject_id = target_deck.subject_id
    else:
        subject_id = request.subject_id
    await ensure_subject_exists(db, subject_id)

    # Avoid regenerating cards that already exist: the subject's cards inside
    # a subject (same dedupe as POST /subjects/{id}/generate-flashcards), the
    # deck's own cards otherwise
    if subject_id is not None:
        existing_fronts = await existing_subject_fronts(db, subject_id)
    elif target_deck is not None:
        result = await db.execute(
            select(Flashcard.front).where(Flashcard.deck_id == target_deck.id)
        )
        existing_fronts = [row[0] for row in result.fetchall()]
    else:
        existing_fronts = []

    # AI call first — nothing is persisted if it fails
    topic = request.topic or (target_deck.title if target_deck else request.title)
    language = request.language or (target_deck.language if target_deck else None)
    lectures = await load_lecture_sources(db, request.lecture_ids)
    try:
        cards_data = await generate_flashcards(
            documents=documents + lectures,
            num_cards=request.num_cards,
            model_id=ai_model.openrouter_id,
            topic=topic,
            custom_prompt=request.custom_prompt,
            language=language,
            existing_fronts=existing_fronts if existing_fronts else None,
        )
    except ValueError as e:
        logger.error(f"Failed to generate flashcards: {str(e)}", exc_info=True)
        raise HTTPException(status_code=500, detail=f"Failed to generate flashcards: {str(e)}")
    except Exception as e:
        logger.error(f"Failed to generate flashcards: {str(e)}", exc_info=True)
        raise HTTPException(
            status_code=500, detail="Failed to generate flashcards. Please try again."
        )

    # Persist deck + cards in a single commit
    if target_deck is not None:
        deck = target_deck
        # The new sources join the deck's, so "generate more" knows them too
        deck.document_ids = (
            list(dict.fromkeys([*(deck.document_ids or []), *(request.document_ids or [])])) or None
        )
        deck.lecture_ids = (
            list(dict.fromkeys([*(deck.lecture_ids or []), *request.lecture_ids])) or None
        )
    else:
        deck_fields = request.model_dump(exclude={"num_cards", "topic", "deck_id"})
        deck = FlashcardDeck(**deck_fields)
        db.add(deck)
    await db.flush()

    for card_data in cards_data:
        db.add(
            Flashcard(
                deck_id=deck.id,
                front=card_data["front"],
                back=card_data["back"],
                source_type="ai_generated",
            )
        )

    await db.commit()
    await db.refresh(deck)

    return CreateAndGenerateDeckResponse(
        deck=FlashcardDeckResponse.model_validate(deck),
        cards_generated=len(cards_data),
    )


@router.post("/decks/{deck_id}/generate", response_model=GenerateFlashcardsResponse)
async def generate_cards_for_deck(
    deck_id: int, request: GenerateFlashcardsRequest, db: AsyncSession = Depends(get_db)
):
    """Generate flashcards for a deck using AI."""
    # Get deck with AI model
    result = await db.execute(select(FlashcardDeck).where(FlashcardDeck.id == deck_id))
    deck = result.scalar_one_or_none()

    if not deck:
        raise HTTPException(status_code=404, detail="Deck not found")

    if not deck.ai_model_id:
        raise HTTPException(status_code=400, detail="Deck has no AI model configured")

    # Get AI model
    result = await db.execute(select(AIModel).where(AIModel.id == deck.ai_model_id))
    ai_model = result.scalar_one_or_none()

    if not ai_model or not ai_model.is_enabled:
        raise HTTPException(status_code=400, detail="AI model not available")

    # Get documents if configured
    documents = []
    if deck.document_ids:
        result = await db.execute(select(Document).where(Document.id.in_(deck.document_ids)))
        documents = list(result.scalars().all())
        # Same validation as create-and-generate: a deleted document must not
        # silently turn into generation without study material
        found_ids = {d.id for d in documents}
        missing_ids = set(deck.document_ids) - found_ids
        if missing_ids:
            raise HTTPException(status_code=404, detail=f"Document(s) not found: {missing_ids}")

    # Get existing card fronts to avoid duplicates
    result = await db.execute(select(Flashcard.front).where(Flashcard.deck_id == deck_id))
    existing_fronts = [row[0] for row in result.fetchall()]

    # Generate flashcards
    topic = request.topic or deck.title
    lectures = await load_lecture_sources(db, deck.lecture_ids)
    try:
        cards_data = await generate_flashcards(
            documents=documents + lectures,
            num_cards=request.num_cards,
            model_id=ai_model.openrouter_id,
            topic=topic,
            custom_prompt=deck.custom_prompt,
            language=deck.language,
            existing_fronts=existing_fronts if existing_fronts else None,
        )
    except ValueError as e:
        logger.error(f"Failed to generate flashcards: {str(e)}", exc_info=True)
        raise HTTPException(status_code=500, detail=f"Failed to generate flashcards: {str(e)}")
    except Exception as e:
        logger.error(f"Failed to generate flashcards: {str(e)}", exc_info=True)
        raise HTTPException(
            status_code=500, detail="Failed to generate flashcards. Please try again."
        )

    # Create flashcard records
    created_cards = []
    for card_data in cards_data:
        card = Flashcard(
            deck_id=deck_id,
            front=card_data["front"],
            back=card_data["back"],
            source_type="ai_generated",
        )
        db.add(card)
        await db.flush()
        created_cards.append(card)

    await db.commit()

    # Refresh cards to get IDs
    for card in created_cards:
        await db.refresh(card)

    return GenerateFlashcardsResponse(
        deck_id=deck_id,
        cards_generated=len(created_cards),
        cards=[FlashcardResponse.model_validate(c) for c in created_cards],
    )


# ============== Card CRUD ==============


@router.get("/decks/{deck_id}/cards", response_model=list[FlashcardResponse])
async def list_cards(deck_id: int, db: AsyncSession = Depends(get_db)):
    """List all cards in a deck."""
    # Verify deck exists
    result = await db.execute(select(FlashcardDeck).where(FlashcardDeck.id == deck_id))
    if not result.scalar_one_or_none():
        raise HTTPException(status_code=404, detail="Deck not found")

    result = await db.execute(
        select(Flashcard).where(Flashcard.deck_id == deck_id).order_by(Flashcard.created_at.desc())
    )
    cards = result.scalars().all()
    lapses = await lapse_counts(db, deck_ids=[deck_id])

    return [
        FlashcardResponse.model_validate(c).model_copy(
            update={
                "lapses": lapses.get(c.id, 0),
                "needs_attention": needs_attention(c, lapses.get(c.id, 0)),
            }
        )
        for c in cards
    ]


@router.post("/decks/{deck_id}/cards", response_model=FlashcardResponse)
async def create_card(deck_id: int, card_data: FlashcardCreate, db: AsyncSession = Depends(get_db)):
    """Create a flashcard manually."""
    # Verify deck exists
    result = await db.execute(select(FlashcardDeck).where(FlashcardDeck.id == deck_id))
    if not result.scalar_one_or_none():
        raise HTTPException(status_code=404, detail="Deck not found")

    card = Flashcard(
        deck_id=deck_id,
        front=card_data.front,
        back=card_data.back,
        source_type="manual",
    )
    db.add(card)
    await db.commit()
    await db.refresh(card)

    return FlashcardResponse.model_validate(card)


@router.put("/cards/{card_id}", response_model=FlashcardResponse)
async def update_card(card_id: int, card_data: FlashcardUpdate, db: AsyncSession = Depends(get_db)):
    """Update a flashcard's content."""
    result = await db.execute(select(Flashcard).where(Flashcard.id == card_id))
    card = result.scalar_one_or_none()

    if not card:
        raise HTTPException(status_code=404, detail="Card not found")

    update_data = card_data.model_dump(exclude_unset=True)
    content_changed = any(getattr(card, key) != value for key, value in update_data.items())
    for key, value in update_data.items():
        setattr(card, key, value)
    if content_changed:
        # The stored explanation describes the old front/back
        card.ai_explanation = None
        card.ai_explanation_material = None

    await db.commit()
    await db.refresh(card)

    return FlashcardResponse.model_validate(card)


async def _card_with_material(db: AsyncSession, card_id: int, model_id: str):
    """Card plus its deck material, cut to what fits into the model."""
    result = await db.execute(
        select(Flashcard).options(selectinload(Flashcard.deck)).where(Flashcard.id == card_id)
    )
    card = result.scalar_one_or_none()
    if not card:
        raise HTTPException(status_code=404, detail="Card not found")

    deck = card.deck
    documents = []
    if deck.document_ids:
        # A deleted document just drops out of the material
        result = await db.execute(select(Document).where(Document.id.in_(deck.document_ids)))
        documents = list(result.scalars().all())
    lectures = await load_lecture_sources(db, deck.lecture_ids)
    material, status = pick_material(documents + lectures, await model_context_length(model_id))
    return card, material, status


@router.post("/cards/{card_id}/explanation", response_model=CardExplanationResponse)
async def explain_flashcard(
    card_id: int, request: CardExplanationRequest, db: AsyncSession = Depends(get_db)
):
    """AI explanation of why the card's answer is correct.

    The first explanation is stored on the card and returned without a new AI
    call; regenerate replaces it. Reads -> AI call -> one commit.
    """
    result = await db.execute(select(Flashcard).where(Flashcard.id == card_id))
    card = result.scalar_one_or_none()
    if not card:
        raise HTTPException(status_code=404, detail="Card not found")
    if card.ai_explanation and not request.regenerate:
        return CardExplanationResponse(
            explanation=card.ai_explanation,
            material=card.ai_explanation_material or "none",
        )

    model_id = await get_verification_model(db)
    card, material, status = await _card_with_material(db, card_id, model_id)
    front, back = card.front, card.back
    try:
        explanation = await explain_card(model_id, front, back, material, card.deck.language)
    except Exception as e:
        logger.error("Card explanation failed: %s", e, exc_info=True)
        raise HTTPException(status_code=502, detail=ai_error_message(e))

    # Only store it if the card was not edited during the AI call
    await db.refresh(card)
    if (card.front, card.back) == (front, back):
        card.ai_explanation = explanation
        card.ai_explanation_material = status
        await db.commit()

    return CardExplanationResponse(explanation=explanation, material=status)


@router.post("/cards/{card_id}/explanation/ask", response_model=CardFollowUpResponse)
async def ask_about_flashcard(
    card_id: int, request: CardFollowUpRequest, db: AsyncSession = Depends(get_db)
):
    """Answer a follow-up question about the card. The chat is not stored."""
    model_id = await get_verification_model(db)
    card, material, status = await _card_with_material(db, card_id, model_id)
    try:
        answer = await answer_followup(
            model_id,
            card.front,
            card.back,
            card.ai_explanation,
            material,
            [m.model_dump() for m in request.messages],
        )
    except Exception as e:
        logger.error("Card follow-up failed: %s", e, exc_info=True)
        raise HTTPException(status_code=502, detail=ai_error_message(e))

    return CardFollowUpResponse(answer=answer, material=status)


@router.delete("/cards/{card_id}")
async def delete_card(card_id: int, db: AsyncSession = Depends(get_db)):
    """Delete a flashcard."""
    result = await db.execute(select(Flashcard).where(Flashcard.id == card_id))
    card = result.scalar_one_or_none()

    if not card:
        raise HTTPException(status_code=404, detail="Card not found")

    await db.delete(card)
    await db.commit()

    return {"message": "Card deleted successfully"}


# ============== Study Endpoints ==============


@router.get("/decks/{deck_id}/study", response_model=StudyQueueResponse)
async def get_study_cards(
    deck_id: int,
    session_id: int | None = Query(
        None, description="Session being studied (the queue is the same with or without it)"
    ),
    db: AsyncSession = Depends(get_db),
):
    """Get the study queue for a deck."""
    # Get deck to access new_cards_per_day setting
    result = await db.execute(select(FlashcardDeck).where(FlashcardDeck.id == deck_id))
    deck = result.scalar_one_or_none()

    if not deck:
        raise HTTPException(status_code=404, detail="Deck not found")

    # P4.3: the daily new-card limit is deck-wide — counted over all of
    # today's ratings of this deck (single-deck and mixed sessions alike)
    new_cards_reviewed_today = (await new_cards_introduced_today(db, [deck_id])).get(deck_id, 0)
    now = utc_now()

    cards = await get_study_queue(
        db,
        deck_id,
        deck.new_cards_per_day,
        new_cards_reviewed_today,
        new_card_order=deck.new_card_order,
    )

    lapses = await lapse_counts(db, card_ids=[c.id for c in cards])

    return StudyQueueResponse(
        deck_id=deck_id,
        total_cards=len(cards),
        cards=[_study_card(c, lapses, now) for c in cards],
    )


@router.get("/decks/{deck_id}/incomplete-session")
async def get_incomplete_session_info(deck_id: int, db: AsyncSession = Depends(get_db)):
    """
    Check if there's an incomplete session for this deck.
    Returns session info if found, null if not.
    """
    return _incomplete_session_info(await get_incomplete_session(db, deck_id))


def _incomplete_session_info(session: StudySession | None) -> dict:
    """Resume-prompt payload for an incomplete session (or none)."""
    if not session:
        return {"has_incomplete_session": False}

    # Calculate cards studied count
    cards_studied = []
    if session.cards_studied_json:
        try:
            cards_studied = json.loads(session.cards_studied_json)
        except (json.JSONDecodeError, TypeError):
            cards_studied = []

    return {
        "has_incomplete_session": True,
        "session_id": session.id,
        "cards_studied_count": len(cards_studied),
        "started_at": session.started_at.isoformat(),
    }


async def _load_mixed_decks(db: AsyncSession, deck_ids: list[int]) -> list[FlashcardDeck]:
    """The decks of a mixed session, in the given order; 400/404 if invalid."""
    unique_ids = sorted(set(deck_ids))
    if len(unique_ids) < 2:
        raise HTTPException(status_code=400, detail="Select at least two decks")
    result = await db.execute(select(FlashcardDeck).where(FlashcardDeck.id.in_(unique_ids)))
    decks = sorted(result.scalars().all(), key=lambda d: d.id)
    if len(decks) != len(unique_ids):
        raise HTTPException(status_code=404, detail="Deck not found")
    return decks


@router.get("/study", response_model=StudyQueueResponse)
async def get_mixed_study_cards(
    deck_ids: list[int] = Query(..., description="Decks to study together"),
    session_id: int | None = Query(
        None, description="Session being studied (the queue is the same with or without it)"
    ),
    db: AsyncSession = Depends(get_db),
):
    """Get one mixed study queue across several decks."""
    decks = await _load_mixed_decks(db, deck_ids)
    cards = await get_mixed_study_queue(db, decks)
    now = utc_now()
    titles = {deck.id: deck.title for deck in decks}
    lapses = await lapse_counts(db, card_ids=[c.id for c in cards])

    return StudyQueueResponse(
        deck_id=None,
        total_cards=len(cards),
        cards=[_study_card(c, lapses, now, titles[c.deck_id]) for c in cards],
    )


@router.get("/incomplete-session")
async def get_mixed_incomplete_session_info(
    deck_ids: list[int] = Query(..., description="Decks of the mixed session"),
    db: AsyncSession = Depends(get_db),
):
    """Check if there's an incomplete mixed session for exactly these decks."""
    decks = await _load_mixed_decks(db, deck_ids)
    session = await get_incomplete_session(db, None, deck_ids=[d.id for d in decks])
    return _incomplete_session_info(session)


# ============== Practice (read-only) ==============


async def _load_practice_decks(db: AsyncSession, deck_ids: list[int]) -> dict[int, str]:
    """Deck id -> title of the practice decks, by id; 404 if one is missing."""
    unique_ids = sorted(set(deck_ids))
    result = await db.execute(
        select(FlashcardDeck.id, FlashcardDeck.title)
        .where(FlashcardDeck.id.in_(unique_ids))
        .order_by(FlashcardDeck.id)
    )
    titles = dict(result.all())
    if len(titles) != len(unique_ids):
        raise HTTPException(status_code=404, detail="Deck not found")
    return titles


@router.get("/practice/counts", response_model=PracticeCounts)
async def get_practice_counts(
    deck_ids: list[int] = Query(..., description="Decks to practice (one or more)"),
    days: int = Query(7, ge=1, le=30, description="Due soon: due within this many days"),
    db: AsyncSession = Depends(get_db),
):
    """How many cards each practice filter would pick (read-only)."""
    titles = await _load_practice_decks(db, deck_ids)
    _, by_filter = await practice_cards(db, list(titles), utc_now(), days)
    return PracticeCounts(
        all=len(by_filter["all"]),
        weak=len(by_filter["weak"]),
        due_soon=len(by_filter["due_soon"]),
        days=days,
    )


@router.get("/practice", response_model=PracticeResponse)
async def get_practice_cards(
    deck_ids: list[int] = Query(..., description="Decks to practice (one or more)"),
    filter: PracticeFilter = Query("all", description="all | weak | due_soon"),
    days: int = Query(7, ge=1, le=30, description="Due soon: due within this many days"),
    db: AsyncSession = Depends(get_db),
):
    """Cards for a practice round. Read-only: practice never changes a schedule."""
    titles = await _load_practice_decks(db, deck_ids)
    lapses, by_filter = await practice_cards(db, list(titles), utc_now(), days)
    mixed = len(titles) > 1
    return PracticeResponse(
        deck_ids=list(titles),
        filter=filter,
        cards=[
            _study_card(c, lapses, None, titles[c.deck_id] if mixed else None)
            for c in by_filter[filter]
        ],
    )


async def _review_by_client_id(
    db: AsyncSession, client_review_id: str | None
) -> FlashcardReview | None:
    """The stored rating with this client_review_id, if any."""
    if client_review_id is None:
        return None
    result = await db.execute(
        select(FlashcardReview).where(FlashcardReview.client_review_id == client_review_id)
    )
    return result.scalar_one_or_none()


async def _duplicate_review_response(
    db: AsyncSession, existing: FlashcardReview, card_id: int
) -> ReviewResponse:
    """Answer a repeated client_review_id with the card's current state."""
    if existing.card_id != card_id:
        raise HTTPException(
            status_code=409, detail="This review id was already used for another card"
        )
    result = await db.execute(select(Flashcard).where(Flashcard.id == card_id))
    card = result.scalar_one_or_none()
    if not card:
        raise HTTPException(status_code=404, detail="Card not found")
    return ReviewResponse(
        card_id=card_id,
        rating=existing.rating,
        new_state=card.state,
        next_review_at=card.next_review_at,
        interval_days=card.interval_days,
        interval_previews=preview_intervals(card, utc_now()),
        duplicate=True,
    )


@router.post("/cards/{card_id}/review", response_model=ReviewResponse)
async def submit_review(
    card_id: int,
    review: ReviewSubmit,
    session_id: int | None = Query(None, description="Session ID to track progress"),
    db: AsyncSession = Depends(get_db),
):
    """Submit a review rating for a flashcard.

    With a client_review_id the call is idempotent: a retry or offline replay
    of an already stored rating changes nothing and returns the current card
    state (duplicate=true). This check runs before the session checks, so a
    replay after the session was completed is still recognised.
    """
    existing = await _review_by_client_id(db, review.client_review_id)
    if existing is not None:
        return await _duplicate_review_response(db, existing, card_id)

    result = await db.execute(select(Flashcard).where(Flashcard.id == card_id))
    card = result.scalar_one_or_none()

    if not card:
        raise HTTPException(status_code=404, detail="Card not found")

    # Resolve the session before changing any card state. This avoids orphaned
    # review records when a stale/mismatched session id was supplied.
    session = None
    if session_id is not None:
        result = await db.execute(select(StudySession).where(StudySession.id == session_id))
        session = result.scalar_one_or_none()
        if not session:
            raise HTTPException(status_code=404, detail="Study session not found")
        if session.completed_at:
            raise HTTPException(status_code=400, detail="Study session already completed")
        if (session.deck_id is not None and session.deck_id != card.deck_id) or (
            session.deck_ids is not None and card.deck_id not in session.deck_ids
        ):
            raise HTTPException(
                status_code=400, detail="Card does not belong to the study session deck"
            )

    # Store old state for review record
    old_state = card.state
    old_interval = card.interval_days

    # One `now` per request; an offline replay is scheduled from the time it
    # was rated (clamped), previews always from the real time
    request_now = utc_now()
    now = clamp_reviewed_at(review.reviewed_at, card.last_reviewed_at, request_now)
    new_state, new_ef, new_interval, new_reps, new_step, next_review = calculate_next_review(
        state=card.state,
        easiness_factor=card.easiness_factor,
        interval_days=card.interval_days,
        repetitions=card.repetitions,
        learning_step=card.learning_step,
        rating=review.rating,
        now=now,
        last_reviewed_at=card.last_reviewed_at,
    )

    # Update card
    card.state = new_state
    card.easiness_factor = new_ef
    card.interval_days = new_interval
    card.repetitions = new_reps
    card.learning_step = new_step
    card.next_review_at = to_utc(next_review)
    card.last_reviewed_at = to_utc(now)

    # Create review record
    review_record = FlashcardReview(
        card_id=card_id,
        session_id=session.id if session else None,
        rating=review.rating,
        time_taken_ms=review.time_taken_ms,
        state_before=old_state,
        interval_before=old_interval,
        reviewed_at=to_utc(now),
        client_review_id=review.client_review_id,
    )
    db.add(review_record)

    # Update session if provided
    if session:
        # Track studied card
        cards_studied = set()
        if session.cards_studied_json:
            try:
                cards_studied = set(json.loads(session.cards_studied_json))
            except (json.JSONDecodeError, TypeError):
                pass
        cards_studied.add(card_id)
        session.cards_studied_json = json.dumps(list(cards_studied))

        # Always stamp the study date so the daily new-card quota resets
        # correctly the next day — even when this session only touched
        # review/relearning cards and no new ones
        today = study_day(now)
        if session.study_date != today:
            session.new_cards_reviewed_today = 0
        session.study_date = today

        if old_state == "new" and review.rating >= 2:  # Rating >= Hard counts as reviewed
            session.new_cards_reviewed_today = (session.new_cards_reviewed_today or 0) + 1

    try:
        await db.commit()
    except IntegrityError:
        # The same client_review_id was stored concurrently: keep that one
        await db.rollback()
        existing = await _review_by_client_id(db, review.client_review_id)
        if existing is None:
            raise
        return await _duplicate_review_response(db, existing, card_id)
    await db.refresh(card)

    return ReviewResponse(
        card_id=card_id,
        rating=review.rating,
        new_state=card.state,
        next_review_at=card.next_review_at,
        interval_days=card.interval_days,
        interval_previews=preview_intervals(card, request_now),
    )


# ============== Study Sessions ==============


@router.post("/sessions", response_model=StudySessionResponse)
async def start_session(session_data: StudySessionCreate, db: AsyncSession = Depends(get_db)):
    """Start a new study session (one deck, or several decks mixed)."""
    if session_data.deck_ids is not None:
        if session_data.deck_id is not None:
            raise HTTPException(status_code=400, detail="Give either deck_id or deck_ids")
        decks = await _load_mixed_decks(db, session_data.deck_ids)
        session = StudySession(deck_ids=[d.id for d in decks])
        db.add(session)
        await db.commit()
        await db.refresh(session)
        return StudySessionResponse.model_validate(session)

    # Verify deck exists if specified
    if session_data.deck_id:
        result = await db.execute(
            select(FlashcardDeck).where(FlashcardDeck.id == session_data.deck_id)
        )
        if not result.scalar_one_or_none():
            raise HTTPException(status_code=404, detail="Deck not found")

    session = StudySession(deck_id=session_data.deck_id)
    db.add(session)
    await db.commit()
    await db.refresh(session)

    return StudySessionResponse.model_validate(session)


@router.post("/sessions/{session_id}/complete", response_model=StudySessionResponse)
async def complete_session(
    session_id: int,
    completion: StudySessionComplete,
    db: AsyncSession = Depends(get_db),
):
    """Complete a study session and save stats."""
    result = await db.execute(select(StudySession).where(StudySession.id == session_id))
    session = result.scalar_one_or_none()

    if not session:
        raise HTTPException(status_code=404, detail="Session not found")

    if session.completed_at:
        raise HTTPException(status_code=400, detail="Session already completed")

    # Reviews carry their session ID. Time-window filtering would attribute a
    # review made in an overlapping session for the same deck to this session.
    result = await db.execute(
        select(FlashcardReview).where(FlashcardReview.session_id == session.id)
    )
    reviews = result.scalars().all()

    session.completed_at = utc_now()
    session.total_time_ms = completion.total_time_ms
    session.cards_reviewed = len(reviews)
    session.cards_again = sum(1 for r in reviews if r.rating == 1)
    session.cards_hard = sum(1 for r in reviews if r.rating == 2)
    session.cards_good = sum(1 for r in reviews if r.rating == 3)
    session.cards_easy = sum(1 for r in reviews if r.rating == 4)

    await db.commit()
    await db.refresh(session)

    return StudySessionResponse.model_validate(session)


@router.get("/sessions/{session_id}", response_model=StudySessionResponse)
async def get_session(session_id: int, db: AsyncSession = Depends(get_db)):
    """Get a study session."""
    result = await db.execute(select(StudySession).where(StudySession.id == session_id))
    session = result.scalar_one_or_none()

    if not session:
        raise HTTPException(status_code=404, detail="Session not found")

    return StudySessionResponse.model_validate(session)


# ============== Stats ==============


@router.get("/stats", response_model=GlobalStats)
async def get_stats(db: AsyncSession = Depends(get_db)):
    """Get global flashcard statistics."""
    stats = await get_global_stats(db)
    return GlobalStats(**stats)


@router.get("/streak", response_model=StreakResponse)
async def get_streak(db: AsyncSession = Depends(get_db)):
    """P4.2: study streak, daily goal progress and what's due today."""
    streak = await get_streak_stats(db)
    stats = await get_global_stats(db)
    return StreakResponse(**streak, due_today=stats["due_today"])


@router.get("/decks/{deck_id}/stats", response_model=DeckStats)
async def get_deck_statistics(deck_id: int, db: AsyncSession = Depends(get_db)):
    """Get statistics for a specific deck."""
    result = await db.execute(select(FlashcardDeck).where(FlashcardDeck.id == deck_id))
    if not result.scalar_one_or_none():
        raise HTTPException(status_code=404, detail="Deck not found")

    stats = await get_deck_stats(db, deck_id)
    return DeckStats(**stats)


# ============== Test Integration ==============


@router.post("/from-test/{test_id}", response_model=CreateFromTestResponse)
async def create_from_test(
    test_id: int, request: CreateFromTestRequest, db: AsyncSession = Depends(get_db)
):
    """Create flashcards from test questions (wrong answers by default)."""
    # Get test with questions
    result = await db.execute(
        select(Test)
        .options(selectinload(Test.questions), selectinload(Test.config))
        .where(Test.id == test_id)
    )
    test = result.scalar_one_or_none()

    if not test:
        raise HTTPException(status_code=404, detail="Test not found")

    if test.status != "completed":
        raise HTTPException(status_code=400, detail="Test must be completed first")

    # Get or create deck
    if request.deck_id:
        result = await db.execute(select(FlashcardDeck).where(FlashcardDeck.id == request.deck_id))
        deck = result.scalar_one_or_none()
        if not deck:
            raise HTTPException(status_code=404, detail="Deck not found")
        # Duplicate protection: a card per source question may only exist
        # once per deck, so re-importing the same test never duplicates cards
        existing_result = await db.execute(
            select(Flashcard.source_question_id).where(
                Flashcard.deck_id == deck.id,
                Flashcard.source_question_id.isnot(None),
            )
        )
        existing_ids = [row[0] for row in existing_result.all()]
    else:
        # Create new deck
        deck_title = (
            request.deck_title
            or f"From Test: {test.config.title if test.config else f'Test #{test_id}'}"
        )
        deck = FlashcardDeck(title=deck_title)
        db.add(deck)
        await db.flush()
        # New deck: no duplicates possible
        existing_ids = []

    # Convert questions to flashcards
    cards_data = create_flashcards_from_questions(test.questions, request.wrong_only)

    # Skip questions this deck already has cards for
    cards_data, cards_skipped = filter_existing_cards(cards_data, existing_ids)

    if not cards_data:
        if request.wrong_only:
            detail = (
                f"No new cards to create: all eligible questions already "
                f"have cards in this deck ({cards_skipped} skipped)"
                if cards_skipped
                else "No wrong answers to convert"
            )
        else:
            detail = "No questions to convert"
        raise HTTPException(status_code=400, detail=detail)

    # Create flashcard records
    created_cards = []
    for card_data in cards_data:
        card = Flashcard(
            deck_id=deck.id,
            front=card_data["front"],
            back=card_data["back"],
            source_type=card_data.get("source_type", "from_test"),
            source_question_id=card_data.get("source_question_id"),
        )
        db.add(card)
        await db.flush()
        created_cards.append(card)

    await db.commit()

    # Refresh to get IDs
    for card in created_cards:
        await db.refresh(card)

    return CreateFromTestResponse(
        deck_id=deck.id,
        cards_created=len(created_cards),
        cards_skipped=cards_skipped,
        cards=[FlashcardResponse.model_validate(c) for c in created_cards],
    )
