import json
import logging
import math
import re
from typing import Any

from app.errors import UserError
from app.models import Document
from app.services.exam_objectives import (
    exam_objectives_section,
    format_documents,
    split_exam_objectives,
)
from app.services.generation_progress import GenerationCancelled
from app.services.language import language_section
from app.services.openrouter_client import chat_completion_json

logger = logging.getLogger(__name__)


def build_prompt(
    documents: list[Document],
    num_questions: int,
    num_choices: int,
    topic: str = "",
    custom_prompt: str = None,
    existing_questions: list[str] = None,
    language: str | None = None,
) -> str:
    """Build the prompt for generating test questions"""

    # Normalize empty strings to None for consistency
    if custom_prompt is not None and not custom_prompt.strip():
        custom_prompt = None

    # Base output format instructions (always included)
    output_format = """OUTPUT FORMAT - Return ONLY a valid JSON object like this example:
{
  "questions": [
    {
      "question": "What is the capital of France?",
      "choices": ["Paris", "London", "Berlin", "Madrid"],
      "correct_answer": 0,
      "explanation": "Paris is the capital city of France."
    },
    {
      "question": "Which planet is closest to the Sun?",
      "choices": ["Venus", "Mercury", "Mars", "Earth"],
      "correct_answer": 1,
      "explanation": "Mercury is the closest planet to the Sun."
    }
  ]
}

CRITICAL RULES:
- The top level must be a JSON object with a single key "questions" containing the array of questions
- "choices" must be a simple JSON array of strings: ["choice1", "choice2", "choice3", "choice4"]
- Do NOT use letter prefixes like "A:" or "B:" in choices
- "correct_answer" is the 0-based index (0 for first choice, 1 for second, etc.)
- Return ONLY the JSON object, no markdown, no extra text"""

    # Check if we have documents or just a topic
    if documents:
        # Exam objectives get their own focus section instead of being mixed
        # into the study materials
        study_docs, objective_docs = split_exam_objectives(documents)
        objectives = exam_objectives_section(objective_docs, has_study_materials=bool(study_docs))
        if study_docs:
            source = "the following study materials"
            materials = f"STUDY MATERIALS:\n{format_documents(study_docs)}"
            if objectives:
                materials += f"\n\n{objectives}"
        else:
            source = "the following exam objectives"
            materials = objectives

        # Use custom prompt if provided, otherwise use default
        if custom_prompt:
            prompt = f"""You are an expert test creator. Based on {source}, create {num_questions} multiple-choice questions.

{materials}

CUSTOM INSTRUCTIONS:
{custom_prompt}

REQUIREMENTS:
1. Create exactly {num_questions} questions
2. Each question must have exactly {num_choices} choices
3. Each question must have exactly one correct answer
4. Provide a brief explanation for why the correct answer is correct

{output_format}"""
        else:
            prompt = f"""You are an expert test creator. Based on {source}, create {num_questions} multiple-choice questions to help someone prepare for an exam.

{materials}

REQUIREMENTS:
1. Create exactly {num_questions} questions
2. Each question must have exactly {num_choices} choices
3. Questions should test understanding, not just memorization
4. Include a mix of difficulty levels
5. Each question must have exactly one correct answer
6. Provide a brief explanation for why the correct answer is correct

{output_format}"""
    else:
        # Topic-based generation without documents
        if custom_prompt:
            prompt = f"""You are an expert test creator. Create {num_questions} multiple-choice questions about the following topic.

TOPIC: {topic}

CUSTOM INSTRUCTIONS:
{custom_prompt}

REQUIREMENTS:
1. Create exactly {num_questions} questions about "{topic}"
2. Each question must have exactly {num_choices} choices
3. Each question must have exactly one correct answer
4. Provide a brief explanation for why the correct answer is correct

{output_format}"""
        else:
            prompt = f"""You are an expert test creator. Create {num_questions} multiple-choice questions about the following topic to help someone learn and test their knowledge.

TOPIC: {topic}

REQUIREMENTS:
1. Create exactly {num_questions} questions about "{topic}"
2. Each question must have exactly {num_choices} choices
3. Questions should cover important concepts, facts, and understanding of the topic
4. Include a mix of difficulty levels (easy, medium, hard)
5. Each question must have exactly one correct answer
6. Provide a brief explanation for why the correct answer is correct

{output_format}"""

    # Add existing questions to avoid duplicates
    if existing_questions:
        questions_list = "\n".join(f"- {q}" for q in existing_questions)
        prompt += f"""

PREVIOUSLY GENERATED QUESTIONS (DO NOT REPEAT):
{questions_list}

IMPORTANT: Create NEW questions that are different from the ones listed above. Do not rephrase or create variations of these existing questions."""

    prompt += f"\n\n{language_section(language)}"

    return prompt


async def generate_test_questions(
    documents: list[Document],
    num_questions: int,
    num_choices: int,
    model_id: str,
    topic: str = "",
    custom_prompt: str = None,
    existing_questions: list[str] = None,
    on_progress=None,
    language: str | None = None,
) -> list[dict[str, Any]]:
    """
    Generate test questions using OpenRouter API.

    Uses a tiered approach for token efficiency:
    1. Try to generate all questions in a single call (most efficient)
    2. Fall back to medium batches (25) if single call fails
    3. Final fallback to small batches (10) for reliability

    This avoids resending documents multiple times, which was causing 5x+ token overhead.

    Questions already paid for are reused across strategy fallbacks: the
    valid output of a short strategy is kept and passed to the next
    strategy (as collected questions AND as "do not repeat" hints), and
    only the missing difference is regenerated. Duplicates — including
    questions already in the DB, passed via existing_questions — are
    filtered out.
    """

    # Start with any previously existing questions passed to the function
    current_existing = list(existing_questions) if existing_questions else []
    collected: list[dict[str, Any]] = []
    seen_texts = {str(q).strip().casefold() for q in current_existing}

    def _merge(new_questions: list[dict[str, Any]]) -> None:
        """Collect questions that are not already known (new or DB)."""
        for q in new_questions:
            text = str(q["question"]).strip().casefold()
            if text in seen_texts:
                continue
            seen_texts.add(text)
            current_existing.append(q["question"])
            collected.append(q)

    async def report(**kw):
        if on_progress is not None:
            await on_progress(**kw)

    # Strategy 1: Try single call for all questions (most token-efficient)
    # This works well for most models - 60 questions = ~7,200 output tokens
    if num_questions <= 60:
        try:
            await report(
                stage="Generating questions",
                done=0,
                total=num_questions,
                message="Generating all questions in a single call",
            )
            questions = await _generate_batch(
                documents,
                num_questions,
                num_choices,
                model_id,
                topic,
                custom_prompt,
                current_existing,
                language,
            )
            _merge(questions)
            if len(collected) >= num_questions * 0.8:  # Accept if we got at least 80%
                return collected[:num_questions]
        except GenerationCancelled:
            # P6.2: a requested cancellation must leave the fallback chain —
            # continuing here would fire further paid AI calls.
            raise
        except Exception as e:
            # Log and continue to fallback strategy
            logger.warning("Single-call generation failed, falling back to batches: %s", e)

    # Only the missing difference is regenerated by the fallback strategies
    remaining = num_questions - len(collected)

    # Strategy 2: Medium batches (25 questions each)
    # More reliable than single call, still much more efficient than small batches
    MEDIUM_BATCH_SIZE = 25

    try:
        strategy_questions = await _generate_with_batch_size(
            documents,
            remaining,
            num_choices,
            model_id,
            topic,
            custom_prompt,
            current_existing,
            MEDIUM_BATCH_SIZE,
            report,
            progress_done=len(collected),
            progress_total=num_questions,
            language=language,
        )
        _merge(strategy_questions)
        if len(collected) >= num_questions * 0.8:
            return collected[:num_questions]
    except GenerationCancelled:
        raise
    except Exception as e:
        logger.warning("Medium batch generation failed, falling back to small batches: %s", e)

    # Strategy 3: Small batches (10 questions each) - most reliable fallback
    remaining = num_questions - len(collected)
    SMALL_BATCH_SIZE = 10
    try:
        strategy_questions = await _generate_with_batch_size(
            documents,
            remaining,
            num_choices,
            model_id,
            topic,
            custom_prompt,
            current_existing,
            SMALL_BATCH_SIZE,
            report,
            progress_done=len(collected),
            progress_total=num_questions,
            language=language,
        )
        _merge(strategy_questions)
    except GenerationCancelled:
        raise
    except Exception:
        if not collected:
            raise
        logger.warning(
            "Final generation strategy failed; keeping %d questions", len(collected), exc_info=True
        )

    return collected[:num_questions]


async def _generate_with_batch_size(
    documents: list[Document],
    num_questions: int,
    num_choices: int,
    model_id: str,
    topic: str,
    custom_prompt: str,
    existing_questions: list[str],
    batch_size: int,
    on_progress=None,
    progress_done: int = 0,
    progress_total: int | None = None,
    language: str | None = None,
) -> list[dict[str, Any]]:
    """Generate questions using the specified batch size.

    num_questions is the remaining deficit for THIS call. progress_done /
    progress_total position the cumulative progress inside a fallback
    chain (the orchestrator has already collected progress_done
    questions out of progress_total).

    Questions whose text is already known (from existing_questions, which
    carries preceding strategies and DB questions, or from earlier
    batches of this call) are not repeated: they leave the remaining
    batch budget intact for genuinely new questions."""

    all_questions = []
    num_batches = math.ceil(num_questions / batch_size)
    current_existing = list(existing_questions) if existing_questions else []
    seen_texts = {str(q).strip().casefold() for q in current_existing}
    progress_total_num = progress_total if progress_total is not None else num_questions

    for i in range(num_batches):
        # P6.2: report batch progress between AI calls (also the point
        # where a user cancellation is noticed and raises)
        if on_progress is not None:
            await on_progress(
                stage="Generating questions",
                batch=i + 1,
                batches_total=num_batches,
                done=progress_done + len(all_questions),
                total=progress_total_num,
                message=f"Batch {i + 1} of {num_batches}",
            )
        questions_in_batch = min(batch_size, num_questions - len(all_questions))

        if questions_in_batch <= 0:
            break

        try:
            batch_questions = await _generate_batch(
                documents,
                questions_in_batch,
                num_choices,
                model_id,
                topic,
                custom_prompt,
                current_existing,
                language,
            )

            # A repeated question must not eat into the remaining budget
            new_questions = []
            for q in batch_questions:
                text = str(q["question"]).strip().casefold()
                if text in seen_texts:
                    continue
                seen_texts.add(text)
                new_questions.append(q)
                # Add new questions to existing list for the next batch to avoid duplicates
                current_existing.append(q["question"])
            all_questions.extend(new_questions)

        except GenerationCancelled:
            # P6.2: a cancellation must not be turned into a partial result
            # (break) — it has to escape the whole fallback chain.
            raise
        except Exception as e:
            if not all_questions:
                raise e
            # Return what we have so far
            break

    return all_questions


async def _generate_batch(
    documents: list[Document],
    num_questions: int,
    num_choices: int,
    model_id: str,
    topic: str = "",
    custom_prompt: str = None,
    existing_questions: list[str] = None,
    language: str | None = None,
) -> list[dict[str, Any]]:
    """Generate a single batch of test questions using OpenRouter API"""

    prompt = build_prompt(
        documents, num_questions, num_choices, topic, custom_prompt, existing_questions, language
    )

    content = await chat_completion_json(
        model_id=model_id,
        system_prompt="You are an expert educational test creator. Always respond with valid JSON only, no markdown formatting.",
        user_prompt=prompt,
        temperature=0.7,
        # max_tokens intentionally omitted: large documents need the full
        # context window
    )

    # Parse the JSON response
    questions = parse_questions_response(content, num_choices)

    return questions


def _repair_choices_arrays(content: str) -> str:
    """Repair common AI formatting mistakes — but ONLY inside
    `"choices": [...]` spans, never globally over the response.

    The old global regexes rewrote any `X: "text"` pattern they found,
    destroying legitimate question and explanation contents
    (roadmap P1.2). Scoped to the choices array these rewrites are safe:
    they normalise choices written as ["A": "text"], [A: "text"] or
    ["A. text"] into plain string lists.
    """

    def _repair_span(match: Any) -> str:
        repaired = match.group(0)
        # Fix: ["A": "text", "B": "text"] -> ["text", "text"]
        repaired = re.sub(r'"([A-Z])"\s*:\s*"([^"]*)"', r'"\2"', repaired)
        # Fix: [A: "text", B: "text"] -> ["text", "text"]
        repaired = re.sub(r'([A-Z])\s*:\s*"([^"]*)"', r'"\2"', repaired)
        # Fix: letter prefixes like "A. text" or "A) text"
        repaired = re.sub(r'"([A-Z])[.\)]\s*([^"]*)"', r'"\2"', repaired)
        return repaired

    return re.sub(
        r'"choices"\s*:\s*\[[^\]]*\]',
        _repair_span,
        content,
        flags=re.DOTALL,
    )


def parse_questions_response(content: str, num_choices: int) -> list[dict[str, Any]]:
    """Parse the AI response and extract questions"""

    # Try to extract JSON from the response
    content = content.strip()

    # Remove markdown code blocks if present
    if content.startswith("```"):
        # Find the end of the code block
        lines = content.split("\n")
        if lines[0].startswith("```"):
            lines = lines[1:]  # Remove opening ```
        if lines[-1].strip() == "```":
            lines = lines[:-1]  # Remove closing ```
        content = "\n".join(lines)

    # Try to find JSON array in the content
    json_match = re.search(r"\[[\s\S]*\]", content)
    if json_match:
        content = json_match.group()

    try:
        questions = json.loads(content)
    except json.JSONDecodeError as e:
        # Repair regexes run ONLY here, after the parse failed, and only
        # inside "choices" arrays (roadmap P1.2)
        try:
            questions = json.loads(_repair_choices_arrays(content))
        except json.JSONDecodeError:
            # Try a more aggressive fix - extract question objects manually
            try:
                questions = extract_questions_fallback(content, num_choices)
            except Exception:
                raise UserError(
                    "ai_unreadable",
                    f"Failed to parse AI response as JSON: {str(e)}\nResponse: {content[:500]}",
                )

    if isinstance(questions, dict):
        # Structured output format: {"questions": [...]}
        questions = questions.get("questions")
    if not isinstance(questions, list):
        raise UserError("ai_unreadable", "AI response is not a list of questions")

    # Validate and normalize questions
    validated_questions = []
    for q in questions:
        if not isinstance(q, dict):
            continue

        # Validate required fields
        if "question" not in q:
            continue

        # Handle choices - can be list or dict
        choices = q.get("choices", [])
        if isinstance(choices, dict):
            # Convert dict to list (handle {"A": "text", "B": "text"} format)
            sorted_keys = sorted(choices.keys())
            choices = [choices[k] for k in sorted_keys]
        elif isinstance(choices, list):
            # Clean up choices - remove letter prefixes if present
            cleaned_choices = []
            for c in choices:
                if isinstance(c, str):
                    # Remove patterns like "A. ", "A) ", "A: " at the start
                    cleaned = re.sub(r"^[A-Z][.\):\s]+\s*", "", c)
                    cleaned_choices.append(cleaned)
                elif isinstance(c, dict):
                    # Handle {"A": "text"} format in list
                    for v in c.values():
                        cleaned_choices.append(str(v))
                        break
                else:
                    cleaned_choices.append(str(c))
            choices = cleaned_choices

        original_choice_count = len(choices)
        # Ensure we have enough choices
        while len(choices) < num_choices:
            choices.append(f"Choice {len(choices) + 1}")
        choices = choices[:num_choices]

        # Get correct answer. An invalid key discards the question
        # instead of silently clamping it to a valid index — a clamped
        # index marks a WRONG answer as correct (roadmap P1.1).
        raw_correct = q.get("correct_answer")
        correct: Any = raw_correct
        if isinstance(correct, str):
            # Convert letter to index (A=0, B=1, etc.)
            if len(correct) == 1 and correct.upper() in "ABCDEFGH":
                correct = ord(correct.upper()) - 65
            else:
                try:
                    correct = int(correct)
                except ValueError:
                    correct = None
        if isinstance(correct, bool):
            correct = None
        elif isinstance(correct, float):
            correct = int(correct) if math.isfinite(correct) and correct.is_integer() else None
        if not isinstance(correct, int) or not (
            0 <= correct < min(original_choice_count, len(choices))
        ):
            logger.warning(
                "Discarding question with invalid correct_answer (raw=%r, "
                "resolved=%r, num_choices=%d): %s",
                raw_correct,
                correct,
                len(choices),
                str(q["question"])[:80],
            )
            continue

        validated_questions.append(
            {
                "question": str(q["question"]),
                "choices": [str(c) for c in choices],
                "correct_answer": correct,
                "explanation": str(q.get("explanation", "")),
            }
        )

    if not validated_questions:
        raise UserError("ai_unreadable", "No valid questions found in AI response")

    return validated_questions


def extract_questions_fallback(content: str, num_choices: int) -> list[dict[str, Any]]:
    """Fallback parser for malformed JSON responses"""
    questions = []

    # Try to find question patterns
    question_pattern = r'"question"\s*:\s*"([^"]+)"'
    choices_pattern = r'"choices"\s*:\s*\[(.*?)\]'
    correct_pattern = r'"correct_answer"\s*:\s*("[^"\\]*(?:\\.[^"\\]*)*"|[^,}\s]+)'
    explanation_pattern = r'"explanation"\s*:\s*"([^"]*)"'

    # Split by question blocks (roughly)
    blocks = re.split(r"\},\s*\{", content)

    for block in blocks:
        q_match = re.search(question_pattern, block, re.DOTALL)
        if not q_match:
            continue

        question_text = q_match.group(1)

        # Extract choices
        choices = []
        c_match = re.search(choices_pattern, block, re.DOTALL)
        if c_match:
            choices_raw = c_match.group(1)
            try:
                choices = json.loads("[" + choices_raw + "]")
            except json.JSONDecodeError:
                # Recover labelled arrays only through the scoped repair.
                try:
                    repaired = _repair_choices_arrays('{"choices": [' + choices_raw + "]}")
                    choices = json.loads(repaired)["choices"]
                except (json.JSONDecodeError, KeyError):
                    continue

        # Missing or unrecognised keys must never silently mean answer A.
        correct = None
        correct_match = re.search(correct_pattern, block)
        if correct_match:
            raw = correct_match.group(1)
            try:
                val = json.loads(raw)
            except json.JSONDecodeError:
                val = None
            if isinstance(val, str):
                if len(val) == 1 and val.upper() in "ABCDEFGH":
                    correct = ord(val.upper()) - 65
                else:
                    try:
                        correct = int(val)
                    except ValueError:
                        pass
            elif isinstance(val, int) and not isinstance(val, bool):
                correct = val
            elif isinstance(val, float) and math.isfinite(val) and val.is_integer():
                correct = int(val)

        # Extract explanation
        explanation = ""
        exp_match = re.search(explanation_pattern, block, re.DOTALL)
        if exp_match:
            explanation = exp_match.group(1)

        stored_choices = choices[:num_choices] if choices else []
        if question_text and stored_choices:
            # An invalid key discards the block instead of clamping it —
            # and the key must be valid for the STORED (truncated)
            # choice list (roadmap P1.1)
            if isinstance(correct, int) and 0 <= correct < len(stored_choices):
                questions.append(
                    {
                        "question": question_text,
                        "choices": stored_choices,
                        "correct_answer": correct,
                        "explanation": explanation,
                    }
                )
            else:
                logger.warning(
                    "Fallback parser: discarding question with invalid "
                    "correct_answer (raw=%r, stored_choices=%d): %s",
                    correct,
                    len(stored_choices),
                    question_text[:80],
                )

    if not questions:
        raise UserError("ai_unreadable", "Could not extract questions from response")

    return questions


async def verify_question_integrity(
    question_text: str,
    choices: list[str],
    correct_answer_index: int,
    explanation: str,
    verification_model: str,
) -> dict[str, Any]:
    """Verify if a question and its answer key are logically sound.

    verification_model is resolved by the caller (settings table with
    config fallback) so this stays free of DB access.
    """

    prompt = f"""You are a quality assurance assistant for an exam system. 
Please review this multiple-choice question to verify if the "Marked Correct Answer" is actually correct and if the question makes sense.

QUESTION: {question_text}

CHOICES:
{json.dumps(choices, indent=2)}

MARKED CORRECT ANSWER (Index {correct_answer_index}): {choices[correct_answer_index] if 0 <= correct_answer_index < len(choices) else "Invalid Index"}

PROVIDED EXPLANATION: {explanation}

TASK:
Analyze the question logic. 
1. Is the marked answer actually correct?
2. Are the other distractors clearly incorrect?
3. Is the question ambiguous?

OUTPUT JSON ONLY:
{{
  "status": "likely_ok" OR "potential_issue",
  "confidence": "high" OR "medium" OR "low",
  "analysis": "A brief, 1-2 sentence assessment of the question's validity. If you disagree with the answer, explain why."
}}
"""

    content = await chat_completion_json(
        model_id=verification_model,
        system_prompt="You are a helpful assistant that outputs only valid JSON.",
        user_prompt=prompt,
        temperature=0.1,  # Low temperature for more analytical results
        max_tokens=500,
    )

    # Simple cleanup to ensure we get just the JSON
    if "```" in content:
        content = content.split("```")[1]
        if content.strip().startswith("json"):
            content = content.strip()[4:]

    return json.loads(content.strip())
