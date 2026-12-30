"""AI explanation and follow-up chat for flashcards in the study view."""

import json
import sqlite3

import pytest
from fastapi import HTTPException
from pydantic import ValidationError
from sqlalchemy.ext.asyncio import async_sessionmaker, create_async_engine

from app import models
from app.database import Base
from app.errors import UserError
from app.migrations.add_flashcard_explanation import migrate
from app.routers import flashcards as flashcards_router
from app.schemas.flashcard import (
    CardExplanationRequest,
    CardFollowUpRequest,
    FlashcardUpdate,
)
from app.services import card_explainer

MATERIAL = "OSPF elects a designated router to reduce adjacencies on broadcast segments."


@pytest.fixture
async def db(monkeypatch):
    async def verification_model(_db):
        return "test/verifier"

    async def context_length(_model_id):
        return 100_000

    monkeypatch.setattr(flashcards_router, "get_verification_model", verification_model)
    monkeypatch.setattr(flashcards_router, "model_context_length", context_length)

    engine = create_async_engine("sqlite+aiosqlite:///:memory:")
    session_factory = async_sessionmaker(engine, expire_on_commit=False)
    try:
        async with engine.begin() as connection:
            await connection.run_sync(Base.metadata.create_all)
        async with session_factory() as session:
            doc = models.Document(title="OSPF chapter", doc_type="study_guide", content=MATERIAL)
            session.add(doc)
            await session.flush()
            with_material = models.FlashcardDeck(title="Routing", document_ids=[doc.id])
            without_material = models.FlashcardDeck(title="Topic only", language="German")
            session.add_all([with_material, without_material])
            await session.flush()
            session.add_all(
                [
                    models.Flashcard(
                        id=1, deck_id=with_material.id, front="Why a DR?", back="Fewer adjacencies"
                    ),
                    models.Flashcard(
                        id=2,
                        deck_id=without_material.id,
                        front="What is OSPF?",
                        back="A link-state protocol",
                    ),
                ]
            )
            await session.commit()
        async with session_factory() as session:
            yield session
    finally:
        await engine.dispose()


@pytest.fixture
def ai(monkeypatch):
    """Fake AI: records each prompt and answers with the next queued text."""
    calls: list[str] = []

    async def fake(model_id, system_prompt, user_prompt, temperature, max_tokens=None):
        calls.append(user_prompt)
        key = "answer" if '"answer"' in user_prompt else "explanation"
        return json.dumps({key: f"text {len(calls)}"})

    monkeypatch.setattr(card_explainer, "chat_completion_json", fake)
    return calls


async def explain(db, card_id=1, regenerate=False):
    return await flashcards_router.explain_flashcard(
        card_id, CardExplanationRequest(regenerate=regenerate), db
    )


async def test_explanation_uses_material_and_is_reused_without_a_new_call(db, ai):
    first = await explain(db)
    second = await explain(db)

    assert len(ai) == 1
    assert MATERIAL in ai[0] and "Why a DR?" in ai[0]
    assert first.explanation == second.explanation == "text 1"
    assert second.material == "used"


async def test_explain_again_replaces_the_stored_explanation(db, ai):
    await explain(db)
    replaced = await explain(db, regenerate=True)
    reused = await explain(db)

    assert len(ai) == 2
    assert replaced.explanation == reused.explanation == "text 2"


async def test_editing_the_card_deletes_the_stored_explanation(db, ai):
    await explain(db)
    await flashcards_router.update_card(1, FlashcardUpdate(back="Fewer adjacencies"), db)
    assert (await db.get(models.Flashcard, 1)).ai_explanation == "text 1"  # unchanged content

    await flashcards_router.update_card(1, FlashcardUpdate(back="Less LSA flooding"), db)
    card = await db.get(models.Flashcard, 1)
    assert card.ai_explanation is None and card.ai_explanation_material is None


async def test_deck_without_material_is_explained_without_it(db, ai):
    result = await explain(db, card_id=2)

    assert result.material == "none"
    assert "No study material is available" in ai[0]
    assert "Write in German." in ai[0]


async def test_material_too_large_for_the_model_is_left_out_and_remembered(db, ai, monkeypatch):
    async def tiny_context(_model_id):
        return 10

    monkeypatch.setattr(flashcards_router, "model_context_length", tiny_context)
    first = await explain(db)
    reused = await explain(db)

    assert MATERIAL not in ai[0]
    assert first.material == reused.material == "too_large"


async def test_follow_up_sends_material_explanation_and_chat_but_stores_nothing(db, ai):
    await explain(db)
    request = CardFollowUpRequest(
        messages=[
            {"role": "user", "content": "Was passiert, wenn der DR ausfällt?"},
        ]
    )
    result = await flashcards_router.ask_about_flashcard(1, request, db)

    prompt = ai[1]
    assert MATERIAL in prompt and "text 1" in prompt
    assert "Was passiert, wenn der DR ausfällt?" in prompt
    assert result.answer == "text 2" and result.material == "used"
    assert (await db.get(models.Flashcard, 1)).ai_explanation == "text 1"


async def test_failed_ai_call_stores_nothing(db, monkeypatch):
    async def failing(*args, **kwargs):
        raise UserError("openrouter_credit", "OpenRouter API error (402): no credits")

    monkeypatch.setattr(card_explainer, "chat_completion_json", failing)
    with pytest.raises(HTTPException) as exc:
        await explain(db)

    assert (exc.value.status_code, exc.value.code) == (502, "openrouter_credit")
    assert "credit is used up" in exc.value.detail
    assert (await db.get(models.Flashcard, 1)).ai_explanation is None


def test_follow_up_must_end_with_the_learners_question():
    with pytest.raises(ValidationError):
        CardFollowUpRequest(
            messages=[
                {"role": "user", "content": "Why?"},
                {"role": "assistant", "content": "Because."},
            ]
        )


def test_parser_accepts_json_wrapped_in_a_code_fence():
    content = '```json\n{"explanation": "Because of the DR."}\n```'
    assert card_explainer.parse_text_field(content, "explanation") == "Because of the DR."
    with pytest.raises(ValueError):
        card_explainer.parse_text_field("no json here", "explanation")


def test_migration_adds_the_columns_once(tmp_path):
    path = tmp_path / "scio.db"
    conn = sqlite3.connect(path)
    conn.execute("CREATE TABLE flashcards (id INTEGER PRIMARY KEY, front TEXT, back TEXT)")
    conn.commit()
    conn.close()

    migrate(str(path))
    migrate(str(path))

    conn = sqlite3.connect(path)
    columns = {row[1] for row in conn.execute("PRAGMA table_info(flashcards)")}
    conn.close()
    assert {"ai_explanation", "ai_explanation_material"} <= columns
