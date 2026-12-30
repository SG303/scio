"""AI explanations and follow-up answers for flashcards in the study view.

The explanation is grounded in the deck's full material (documents and
lecture notes). When the deck has no material, or the material does not fit
into the model's context window, the AI explains from general knowledge and
the caller tells the learner so. There is deliberately no passage search:
the owner chose accuracy (full material) over cost.
"""

import json
import logging
from collections.abc import Sequence
from typing import Any, Literal

from app.errors import UserError
from app.services import chatgpt_plan, claude_cli
from app.services.exam_objectives import format_documents
from app.services.language import clean_language
from app.services.openrouter import fetch_openrouter_models
from app.services.openrouter_client import chat_completion_json

logger = logging.getLogger(__name__)

MaterialStatus = Literal["used", "too_large", "none"]

# Rough token estimate, same heuristic as the frontend cost estimate
CHARS_PER_TOKEN = 4
# Same fallback as the frontend when a model's context window is unknown
DEFAULT_CONTEXT_LENGTH = 128_000
# Share of the context window the material may take; the rest is left for the
# card, the explanation, the chat history and the answer
MATERIAL_CONTEXT_SHARE = 0.6

SYSTEM_PROMPT = (
    "You are a patient tutor helping a learner understand a flashcard. "
    "Always respond with valid JSON only, no markdown formatting."
)

TEXT_RULES = (
    "Write plain text without Markdown (no headings, bullet markers, bold or code fences). "
    "Separate paragraphs with a blank line."
)


async def model_context_length(model_id: str) -> int:
    """Context window of the model in tokens (fallback when unknown)."""
    if claude_cli.is_subscription_model(model_id):
        return claude_cli.SUBSCRIPTION_CONTEXT_LENGTH
    if chatgpt_plan.is_plan_model(model_id):
        slug = model_id.removeprefix(chatgpt_plan.MODEL_PREFIX)
        for model in await chatgpt_plan.list_models():
            if model.get("slug") == slug and model.get("context_length"):
                return int(model["context_length"])
        return DEFAULT_CONTEXT_LENGTH
    info = (await fetch_openrouter_models()).get(model_id) or {}
    return int(info.get("context_length") or DEFAULT_CONTEXT_LENGTH)


def pick_material(documents: Sequence[Any], context_length: int) -> tuple[str, MaterialStatus]:
    """The deck material as one prompt block, or '' with the reason why not."""
    text = format_documents(documents)
    if not text:
        return "", "none"
    if len(text) / CHARS_PER_TOKEN > context_length * MATERIAL_CONTEXT_SHARE:
        return "", "too_large"
    return text, "used"


def _card_block(front: str, back: str) -> str:
    return f"FLASHCARD\nQuestion (front): {front}\nAnswer (back): {back}"


def _material_block(material: str) -> str:
    if material:
        return (
            "STUDY MATERIAL (the learner's own documents and lecture notes):\n"
            f"{material}\n\n"
            "Base your explanation on this material and use its terms and examples. "
            "If the material does not cover something, say so briefly and explain it "
            "from general knowledge."
        )
    return "No study material is available. Explain from general knowledge."


def build_explanation_prompt(front: str, back: str, material: str, language: str | None) -> str:
    language = clean_language(language)
    language_rule = (
        f"Write in {language}." if language else "Write in the language of the flashcard."
    )
    return f"""Explain to the learner why the answer on this flashcard is correct.

{_card_block(front, back)}

{_material_block(material)}

REQUIREMENTS:
- 3 to 6 sentences: why the answer is correct, how it connects to the material, and a short example where it helps.
- Do not just repeat the answer; make the reasoning behind it clear.
- {language_rule}
- {TEXT_RULES}

OUTPUT FORMAT - Return ONLY a JSON object: {{"explanation": "..."}}"""


def build_followup_prompt(
    front: str,
    back: str,
    explanation: str | None,
    material: str,
    messages: Sequence[dict[str, str]],
) -> str:
    history = "\n\n".join(
        f"{'Learner' if m['role'] == 'user' else 'Tutor'}: {m['content']}" for m in messages
    )
    shown = f"\n\nEXPLANATION ALREADY SHOWN TO THE LEARNER:\n{explanation}" if explanation else ""
    return f"""The learner is studying this flashcard and asks follow-up questions.

{_card_block(front, back)}{shown}

{_material_block(material)}

CONVERSATION SO FAR (the last message is the question to answer):
{history}

REQUIREMENTS:
- Answer the learner's last message directly and concisely (usually under 120 words unless they ask for more detail).
- Answer in the language of the learner's last message.
- Stay on the topic of this flashcard and its material.
- {TEXT_RULES}

OUTPUT FORMAT - Return ONLY a JSON object: {{"answer": "..."}}"""


def parse_text_field(content: str, key: str) -> str:
    """The non-empty string under `key` in the AI's JSON answer.

    Falls back to the outermost {...} block when the model wrapped the JSON
    in extra text (e.g. a code fence); no regex rewriting of the answer.
    """
    candidates = [content]
    start, end = content.find("{"), content.rfind("}")
    if 0 <= start < end:
        candidates.append(content[start : end + 1])
    for candidate in candidates:
        try:
            data = json.loads(candidate)
        except json.JSONDecodeError:
            continue
        value = data.get(key) if isinstance(data, dict) else None
        if isinstance(value, str) and value.strip():
            return value.strip()
    logger.warning("AI answer without a usable %r field: %s", key, content[:300])
    raise UserError("ai_unreadable", "The AI returned an unreadable answer. Please try again.")


async def explain_card(
    model_id: str, front: str, back: str, material: str, language: str | None
) -> str:
    content = await chat_completion_json(
        model_id=model_id,
        system_prompt=SYSTEM_PROMPT,
        user_prompt=build_explanation_prompt(front, back, material, language),
        temperature=0.3,
    )
    return parse_text_field(content, "explanation")


async def answer_followup(
    model_id: str,
    front: str,
    back: str,
    explanation: str | None,
    material: str,
    messages: Sequence[dict[str, str]],
) -> str:
    content = await chat_completion_json(
        model_id=model_id,
        system_prompt=SYSTEM_PROMPT,
        user_prompt=build_followup_prompt(front, back, explanation, material, messages),
        temperature=0.3,
    )
    return parse_text_field(content, "answer")


def ai_error(error: Exception) -> UserError:
    """The reason for a failed AI call, shown in the explanation panel."""
    if isinstance(error, UserError):
        if error.code == "openrouter_credit":
            return UserError(
                error.code,
                "Couldn't reach the AI model: your OpenRouter credit is used up. "
                "Top it up or switch the verification model in Settings.",
            )
        # The key check, the subscriptions and the parser write for the user;
        # what OpenRouter itself answers is not
        if error.code != "openrouter_error":
            return error
    return UserError(
        "ai_unreachable",
        "Couldn't reach the AI model. Check your connection and the verification "
        "model in Settings, then try again.",
    )
