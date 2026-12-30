import logging
from typing import Any

from fastapi import APIRouter, Depends
from sqlalchemy import func, select, text
from sqlalchemy.ext.asyncio import AsyncSession

from app.database import get_db
from app.errors import ApiError
from app.models import AIModel, FlashcardDeck, Subject, TestConfig
from app.schemas.ai_model import AIModelCreate, AIModelResponse, AIModelUpdate
from app.services import chatgpt_plan
from app.services.claude_cli import (
    MODEL_PREFIX,
    SUBSCRIPTION_CONTEXT_LENGTH,
    is_subscription_model,
)
from app.services.default_model import get_default_ai_model_id
from app.services.openrouter import fetch_openrouter_models

router = APIRouter(prefix="/api/models", tags=["ai_models"])
logger = logging.getLogger(__name__)

# Default models to seed the database
# Increment this version when you change DEFAULT_MODELS to force re-seeding
MODELS_VERSION = 4

# Selection criteria (Oct 2026): the app sends whole documents as context and
# needs factually grounded questions/cards, so every default has >=1M context,
# supports response_format, and ranks well on document reasoning and
# hallucination benchmarks (AA GDP.pdf / AA-Omniscience). Pricing and context
# size are shown as separate fields in the UI and therefore stay out of the
# descriptions.
DEFAULT_MODELS = [
    {
        "name": "GPT-6.1 Sol",
        "openrouter_id": "openai/gpt-6.1-sol",
        "description": "OpenAI's strongest model for factual accuracy and document reasoning",
    },
    {
        "name": "Claude Sonnet 5.5",
        "openrouter_id": "anthropic/claude-sonnet-5.5",
        "description": "Anthropic's balanced model: excellent at grounded questions from documents, very low hallucination rate",
    },
    {
        "name": "Gemini 3.8 Flash",
        "openrouter_id": "google/gemini-3.8-flash",
        "description": "Google's fast all-rounder: strong document grounding at a low price",
    },
    {
        "name": "Claude Haiku 5.5",
        "openrouter_id": "anthropic/claude-haiku-5.5",
        "description": "Anthropic's budget model, great for high-volume generation",
    },
    {
        "name": "MiMo V2.6 Pro",
        "openrouter_id": "xiaomi/mimo-v2.6-pro",
        "description": "Best price-performance for very long documents",
    },
]


async def seed_default_models(db: AsyncSession):
    """Seed default AI models - replaces old defaults with new ones.

    P5.3f: only models flagged is_default are replaced on re-seed —
    user-added models are never touched, regardless of their provider.
    Uses transaction safety to ensure atomic operations.
    """
    from app.models import Setting

    try:
        # P5.3f: existing installations may lack the is_default column —
        # add it idempotently before the ORM uses it
        result = await db.execute(text("PRAGMA table_info(ai_models)"))
        columns = {row[1] for row in result.fetchall()}
        if "is_default" not in columns:
            await db.execute(text("ALTER TABLE ai_models ADD COLUMN is_default BOOLEAN DEFAULT 0"))
            await db.commit()

        # Check current models version in database
        try:
            result = await db.execute(select(Setting).where(Setting.key == "models_version"))
            version_setting = result.scalar_one_or_none()
            current_version = int(version_setting.value) if version_setting else 0
        except Exception:
            # Settings table might not exist or other error - assume version 0
            current_version = 0
            version_setting = None

        # If version matches, no need to re-seed
        if current_version >= MODELS_VERSION:
            return

        # Get default model IDs
        default_ids = set(m["openrouter_id"] for m in DEFAULT_MODELS)

        # Delete stale defaults — only rows flagged is_default; user-added
        # models are never matched here. P5.3e-consistent: a stale default that
        # is still referenced (subject/test config/deck) is kept and merely
        # un-flagged, since SQLite FKs are off and a plain delete would leave
        # dangling ai_model_id references.
        reference_counts: dict = {}
        for model_cls in (TestConfig, FlashcardDeck, Subject):
            ref_result = await db.execute(
                select(model_cls.ai_model_id, func.count())
                .where(model_cls.ai_model_id.is_not(None))
                .group_by(model_cls.ai_model_id)
            )
            for model_id, count in ref_result.all():
                reference_counts[model_id] = reference_counts.get(model_id, 0) + count

        global_default_id = await get_default_ai_model_id(db)
        if global_default_id is not None:
            reference_counts[global_default_id] = reference_counts.get(global_default_id, 0) + 1

        result = await db.execute(
            select(AIModel).where(
                AIModel.is_default.is_(True), AIModel.openrouter_id.not_in(default_ids)
            )
        )
        for stale in result.scalars().all():
            if stale.id in reference_counts:
                stale.is_default = False
                logger.info(
                    "Keeping stale default model %s (id=%d): still referenced by "
                    "%d row(s). It is un-flagged so it stops appearing as a default.",
                    stale.openrouter_id,
                    stale.id,
                    reference_counts[stale.id],
                )
            else:
                await db.delete(stale)

        # Add or re-flag the current default models; existing rows also get
        # their name/description synced so text changes reach installations
        # that already carry the model
        result = await db.execute(select(AIModel))
        existing_models = {m.openrouter_id: m for m in result.scalars().all()}
        for model_data in DEFAULT_MODELS:
            existing = existing_models.get(model_data["openrouter_id"])
            if existing is not None:
                existing.is_default = True
                existing.name = model_data["name"]
                existing.description = model_data["description"]
            else:
                db.add(AIModel(is_default=True, **model_data))

        # Update version
        try:
            if version_setting:
                version_setting.value = str(MODELS_VERSION)
            else:
                db.add(Setting(key="models_version", value=str(MODELS_VERSION)))
        except Exception:
            pass  # Settings table might not exist yet

        await db.commit()

    except Exception as e:
        logger.error(f"Failed to seed default models: {e}")
        await db.rollback()
        # Don't raise - seeding failure shouldn't prevent app startup


# Added once, after the first successful Claude sign-in. The CLI aliases
# always point to the newest model of each family.
SUBSCRIPTION_MODELS = [
    {
        "name": "Claude Opus (subscription)",
        "openrouter_id": f"{MODEL_PREFIX}opus",
        "description": "Most capable Claude model via your Claude subscription; uses up your plan limits fastest",
    },
    {
        "name": "Claude Sonnet (subscription)",
        "openrouter_id": f"{MODEL_PREFIX}sonnet",
        "description": "Balanced Claude model via your Claude subscription",
    },
    {
        "name": "Claude Haiku (subscription)",
        "openrouter_id": f"{MODEL_PREFIX}haiku",
        "description": "Fast Claude model via your Claude subscription; easiest on your plan limits",
    },
]
SUBSCRIPTION_MODELS_SEEDED_KEY = "claude_subscription_models_seeded"


async def seed_subscription_models(db: AsyncSession) -> None:
    """Add the Claude subscription models once.

    Runs only the first time so models the user deleted later are not
    re-added on every sign-in. They are user models (is_default=False),
    so the default-model re-seed never removes them.
    """
    from app.models import Setting

    result = await db.execute(select(Setting).where(Setting.key == SUBSCRIPTION_MODELS_SEEDED_KEY))
    if result.scalar_one_or_none() is not None:
        return

    result = await db.execute(select(AIModel.openrouter_id))
    existing_ids = set(result.scalars().all())
    for model_data in SUBSCRIPTION_MODELS:
        if model_data["openrouter_id"] not in existing_ids:
            db.add(AIModel(is_default=False, **model_data))
    db.add(Setting(key=SUBSCRIPTION_MODELS_SEEDED_KEY, value="1"))
    await db.commit()


CHATGPT_MODELS_SEEDED_KEY = "chatgpt_subscription_models_seeded"


async def seed_chatgpt_models(db: AsyncSession) -> None:
    """Add the ChatGPT plan's top models once, after the first sign-in.

    The plan's model list changes over time, so the models come from
    OpenAI instead of a fixed list. If the list cannot be loaded, nothing
    is marked as seeded and the next sign-in tries again.
    """
    from app.models import Setting

    result = await db.execute(select(Setting).where(Setting.key == CHATGPT_MODELS_SEEDED_KEY))
    if result.scalar_one_or_none() is not None:
        return
    plan_models = (await chatgpt_plan.list_models())[: chatgpt_plan.SEEDED_MODEL_COUNT]
    if not plan_models:
        return

    result = await db.execute(select(AIModel.openrouter_id))
    existing_ids = set(result.scalars().all())
    for plan_model in plan_models:
        model_id = f"{chatgpt_plan.MODEL_PREFIX}{plan_model['slug']}"
        if model_id not in existing_ids:
            db.add(
                AIModel(
                    is_default=False,
                    name=f"{plan_model['name']} (subscription)",
                    openrouter_id=model_id,
                    description="Via your ChatGPT subscription; counts toward your plan limits",
                )
            )
    db.add(Setting(key=CHATGPT_MODELS_SEEDED_KEY, value="1"))
    await db.commit()


async def _chatgpt_context_lengths(model_ids: list[str]) -> dict[str, int]:
    """Context window per ChatGPT plan model ID (only fetched when needed)."""
    if not any(chatgpt_plan.is_plan_model(model_id) for model_id in model_ids):
        return {}
    return {
        f"{chatgpt_plan.MODEL_PREFIX}{m['slug']}": m["context_length"]
        for m in await chatgpt_plan.list_models()
        if m.get("context_length")
    }


@router.get("", response_model=list[dict[str, Any]])
async def list_models(enabled_only: bool = False, db: AsyncSession = Depends(get_db)):
    """List all AI models with OpenRouter pricing info"""
    query = select(AIModel)
    if enabled_only:
        query = query.where(AIModel.is_enabled.is_(True))
    query = query.order_by(AIModel.name)

    result = await db.execute(query)
    db_models = result.scalars().all()

    # Fetch OpenRouter data
    openrouter_data = await fetch_openrouter_models()
    chatgpt_contexts = await _chatgpt_context_lengths([m.openrouter_id for m in db_models])

    # Merge data
    models = []
    for model in db_models:
        model_dict = {
            "id": model.id,
            "name": model.name,
            "openrouter_id": model.openrouter_id,
            "description": model.description,
            "is_enabled": model.is_enabled,
            "created_at": model.created_at,
            "pricing": None,
            "context_length": None,
        }

        # Add pricing and context length if available
        if model.openrouter_id in openrouter_data:
            or_model = openrouter_data[model.openrouter_id]
            model_dict["pricing"] = or_model.get("pricing")
            model_dict["context_length"] = or_model.get("context_length")
        elif is_subscription_model(model.openrouter_id):
            model_dict["context_length"] = SUBSCRIPTION_CONTEXT_LENGTH
        elif model.openrouter_id in chatgpt_contexts:
            model_dict["context_length"] = chatgpt_contexts[model.openrouter_id]

        models.append(model_dict)

    return models


@router.get("/{model_id}", response_model=dict[str, Any])
async def get_model(model_id: int, db: AsyncSession = Depends(get_db)):
    """Get a specific AI model with OpenRouter pricing info"""
    result = await db.execute(select(AIModel).where(AIModel.id == model_id))
    model = result.scalar_one_or_none()
    if not model:
        raise ApiError(404, "model_not_found", "Model not found")

    # Fetch OpenRouter data
    openrouter_data = await fetch_openrouter_models()

    model_dict = {
        "id": model.id,
        "name": model.name,
        "openrouter_id": model.openrouter_id,
        "description": model.description,
        "is_enabled": model.is_enabled,
        "created_at": model.created_at,
        "pricing": None,
        "context_length": None,
    }

    # Add pricing and context length if available
    if model.openrouter_id in openrouter_data:
        or_model = openrouter_data[model.openrouter_id]
        model_dict["pricing"] = or_model.get("pricing")
        model_dict["context_length"] = or_model.get("context_length")
    elif is_subscription_model(model.openrouter_id):
        model_dict["context_length"] = SUBSCRIPTION_CONTEXT_LENGTH
    else:
        chatgpt_contexts = await _chatgpt_context_lengths([model.openrouter_id])
        model_dict["context_length"] = chatgpt_contexts.get(model.openrouter_id)

    return model_dict


@router.post("", response_model=AIModelResponse)
async def create_model(model: AIModelCreate, db: AsyncSession = Depends(get_db)):
    """Add a new AI model"""
    # Check if model with same openrouter_id exists
    result = await db.execute(select(AIModel).where(AIModel.openrouter_id == model.openrouter_id))
    if result.scalar_one_or_none():
        raise ApiError(400, "model_exists", "Model with this OpenRouter ID already exists")

    db_model = AIModel(**model.model_dump())
    db.add(db_model)
    await db.commit()
    await db.refresh(db_model)
    return db_model


@router.put("/{model_id}", response_model=AIModelResponse)
async def update_model(model_id: int, model: AIModelUpdate, db: AsyncSession = Depends(get_db)):
    """Update an AI model"""
    result = await db.execute(select(AIModel).where(AIModel.id == model_id))
    db_model = result.scalar_one_or_none()
    if not db_model:
        raise ApiError(404, "model_not_found", "Model not found")

    update_data = model.model_dump(exclude_unset=True)
    for key, value in update_data.items():
        setattr(db_model, key, value)

    await db.commit()
    await db.refresh(db_model)
    return db_model


@router.delete("/{model_id}")
async def delete_model(model_id: int, db: AsyncSession = Depends(get_db)):
    """Delete an AI model.

    P5.3e: refused with 409 while the model is still referenced by test
    configs, flashcard decks or subjects — the message names the references.
    """
    result = await db.execute(select(AIModel).where(AIModel.id == model_id))
    db_model = result.scalar_one_or_none()
    if not db_model:
        raise ApiError(404, "model_not_found", "Model not found")

    references = []
    in_use: dict[str, object] = {}
    for label, model_cls in (
        ("test config", TestConfig),
        ("flashcard deck", FlashcardDeck),
        ("subject", Subject),
    ):
        count_result = await db.execute(
            select(func.count()).select_from(model_cls).where(model_cls.ai_model_id == model_id)
        )
        count = count_result.scalar() or 0
        if count > 0:
            references.append(f"{count} {label}{'s' if count != 1 else ''}")
            in_use[label.split()[-1]] = count

    if await get_default_ai_model_id(db) == model_id:
        references.append("the global default model setting")
        in_use["default"] = True

    if references:
        raise ApiError(
            409,
            "model_in_use",
            (
                f"Model is still referenced by {', '.join(references)}. "
                "Reassign or delete those first."
            ),
            **in_use,
        )

    await db.delete(db_model)
    await db.commit()
    return {"message": "Model deleted successfully"}
