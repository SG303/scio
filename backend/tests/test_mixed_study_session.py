"""Mixed study sessions: one session across several decks."""

import sqlite3

import pytest
from fastapi import HTTPException
from sqlalchemy.ext.asyncio import async_sessionmaker, create_async_engine

from app import models
from app.database import Base
from app.migrations.add_session_deck_ids import migrate
from app.routers import flashcards
from app.schemas.flashcard import ReviewSubmit, StudySessionCreate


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


async def _deck(db, title, new_cards=3, new_cards_per_day=20) -> models.FlashcardDeck:
    deck = models.FlashcardDeck(title=title, new_cards_per_day=new_cards_per_day)
    db.add(deck)
    await db.flush()
    db.add_all(
        models.Flashcard(deck_id=deck.id, front=f"{title} {i}", back="B", state="new")
        for i in range(new_cards)
    )
    await db.commit()
    return deck


async def _start_mixed(db, *decks):
    return await flashcards.start_session(StudySessionCreate(deck_ids=[d.id for d in decks]), db=db)


async def test_mixed_queue_contains_cards_of_every_deck_with_their_titles(db):
    marketing = await _deck(db, "Marketing")
    economics = await _deck(db, "Economics")
    session = await _start_mixed(db, marketing, economics)

    queue = await flashcards.get_mixed_study_cards(
        deck_ids=[marketing.id, economics.id], session_id=session.id, db=db
    )

    assert queue.deck_id is None
    assert queue.total_cards == 6
    assert {c.deck_title for c in queue.cards} == {"Marketing", "Economics"}
    assert all(set(c.interval_previews) == {1, 2, 3, 4} for c in queue.cards)


async def test_each_deck_keeps_its_own_daily_new_card_limit(db):
    big = await _deck(db, "Big", new_cards=10, new_cards_per_day=2)
    small = await _deck(db, "Small", new_cards=3, new_cards_per_day=20)

    queue = await flashcards.get_mixed_study_cards(
        deck_ids=[big.id, small.id], session_id=None, db=db
    )

    titles = [c.deck_title for c in queue.cards]
    assert titles.count("Big") == 2
    assert titles.count("Small") == 3


async def test_new_cards_studied_mixed_count_against_the_single_deck_limit(db):
    """5 new cards learned in a mixed session leave 5 fewer for the deck alone."""
    marketing = await _deck(db, "Marketing", new_cards=10, new_cards_per_day=8)
    economics = await _deck(db, "Economics")
    session = await _start_mixed(db, marketing, economics)

    queue = await flashcards.get_mixed_study_cards(
        deck_ids=[marketing.id, economics.id], session_id=session.id, db=db
    )
    marketing_cards = [c for c in queue.cards if c.deck_title == "Marketing"][:5]
    for card in marketing_cards:
        await flashcards.submit_review(
            card.id, ReviewSubmit(rating=3), session_id=session.id, db=db
        )

    single = await flashcards.get_study_cards(marketing.id, session_id=None, db=db)
    assert len([c for c in single.cards if c.state == "new"]) == 3
    stats = await flashcards.get_deck_statistics(marketing.id, db=db)
    assert stats.new_available == 3


async def test_mixed_session_can_be_resumed_only_for_the_same_decks(db):
    a = await _deck(db, "A")
    b = await _deck(db, "B")
    c = await _deck(db, "C")
    session = await _start_mixed(db, a, b)
    queue = await flashcards.get_mixed_study_cards(
        deck_ids=[a.id, b.id], session_id=session.id, db=db
    )
    await flashcards.submit_review(
        queue.cards[0].id, ReviewSubmit(rating=3), session_id=session.id, db=db
    )

    same = await flashcards.get_mixed_incomplete_session_info(deck_ids=[b.id, a.id], db=db)
    other = await flashcards.get_mixed_incomplete_session_info(deck_ids=[a.id, c.id], db=db)
    single = await flashcards.get_incomplete_session_info(a.id, db=db)

    assert same["has_incomplete_session"] is True
    assert same["session_id"] == session.id
    assert other["has_incomplete_session"] is False
    assert single["has_incomplete_session"] is False

    # Resuming leaves out the card already rated in this session: it is in
    # its 10-minute learning step, not due yet
    resumed = await flashcards.get_mixed_study_cards(
        deck_ids=[a.id, b.id], session_id=session.id, db=db
    )
    assert queue.cards[0].id not in {card.id for card in resumed.cards}


async def test_review_of_a_card_outside_the_mixed_decks_is_rejected(db):
    a = await _deck(db, "A")
    b = await _deck(db, "B")
    outside = await _deck(db, "Outside")
    session = await _start_mixed(db, a, b)
    card = (await flashcards.get_study_cards(outside.id, session_id=None, db=db)).cards[0]

    with pytest.raises(HTTPException) as exc:
        await flashcards.submit_review(
            card.id, ReviewSubmit(rating=3), session_id=session.id, db=db
        )
    assert exc.value.status_code == 400


async def test_mixed_session_needs_two_existing_decks(db):
    a = await _deck(db, "A")

    with pytest.raises(HTTPException) as exc:
        await flashcards.get_mixed_study_cards(deck_ids=[a.id, a.id], session_id=None, db=db)
    assert exc.value.status_code == 400

    with pytest.raises(HTTPException) as exc:
        await flashcards.get_mixed_study_cards(deck_ids=[a.id, 999], session_id=None, db=db)
    assert exc.value.status_code == 404


def test_migration_adds_deck_ids_once(tmp_path):
    path = tmp_path / "old.db"
    conn = sqlite3.connect(path)
    conn.execute("CREATE TABLE study_sessions (id INTEGER PRIMARY KEY, deck_id INTEGER)")
    conn.execute("INSERT INTO study_sessions (deck_id) VALUES (1)")
    conn.commit()
    conn.close()

    migrate(str(path))
    migrate(str(path))  # idempotent

    conn = sqlite3.connect(path)
    assert conn.execute("SELECT deck_id, deck_ids FROM study_sessions").fetchone() == (1, None)
    conn.close()
