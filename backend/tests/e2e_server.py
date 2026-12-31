"""Scio with invented sample data, for the browser tests in frontend/e2e.

Runs the real app on an empty database in a temporary directory, serves the
built frontend from the same origin (like the Docker image) and adds
POST /e2e/reset, which puts the sample data back before every test and signs
the browser in, and POST /e2e/auth to end that. Uses no API key and reads no
.env file; every outgoing request fails.

Usage (from frontend/): uv run --project ../backend python ../backend/tests/e2e_server.py PORT
"""

import contextlib
import os
import sys
import tempfile
from datetime import datetime, timedelta, timezone
from pathlib import Path

BACKEND = Path(__file__).resolve().parent.parent
DIST = BACKEND.parent / "frontend" / "dist"

# Half a minute before NOW in frontend/e2e/fixtures.ts (a Wednesday).
NOW = datetime(2026, 3, 11, 10, 0, tzinfo=timezone.utc)


# Of the invented account "demo"
PASSWORD = "demo-password"


def isolate(data_dir: str) -> None:
    """Point the app at `data_dir` only. Must run before the app is imported."""
    os.chdir(data_dir)  # a developer's backend/.env is not found from here
    os.environ.update(
        DATABASE_PATH=f"{data_dir}/data/scio.db",
        UPLOADS_PATH=f"{data_dir}/uploads",
        CLAUDE_CLI_HOME=f"{data_dir}/claude",
        OPENROUTER_API_KEY="",
        OPENROUTER_BASE_URL="http://127.0.0.1:9",
        ALLOWED_ORIGINS="http://127.0.0.1:9",
        DEBUG="false",
        TZ="UTC",
        # Nothing listens on port 9, so a forgotten request fails at once
        HTTP_PROXY="http://127.0.0.1:9",
        HTTPS_PROXY="http://127.0.0.1:9",
        ALL_PROXY="http://127.0.0.1:9",
        NO_PROXY="",
    )
    sys.path.insert(0, str(BACKEND))


def freeze_clock() -> None:
    """Make every app module read NOW as the current time.

    Each read is a millisecond later than the one before, so rows keep the
    order in which they were created.
    """
    reads = 0

    class FrozenDatetime(datetime):
        @classmethod
        def now(cls, tz=None):
            nonlocal reads
            reads += 1
            now = NOW + timedelta(milliseconds=reads)
            return now.astimezone(tz) if tz else now.replace(tzinfo=None)

    for name, module in list(sys.modules.items()):
        if name.startswith("app.") and getattr(module, "datetime", None) is datetime:
            module.datetime = FrozenDatetime


def ago(days: float = 0, hours: float = 0) -> datetime:
    return NOW - timedelta(days=days, hours=hours)


LECTURE = """# The inner planets

The four inner planets are **rocky** and *small*. See the [overview](https://example.com) for details.

## In order

1. Mercury
2. Venus
3. Earth

- No rings
- Few moons

> Venus is hotter than Mercury.

| Planet | Moons |
| --- | --- |
| Earth | 1 |
| Mars | 2 |

Use `au` for distances.
"""

# (model ID, name, description)
MODELS = [
    ("example/alpha", "Alpha Large", "Careful with long documents"),
    ("example/beta", "Beta Small", "Fast and cheap"),
    ("example/gamma", "Gamma", "All-rounder"),
]

QUESTIONS = [
    ("Which planet is closest to the Sun?", ["Venus", "Mercury", "Mars", "Earth"], 1),
    ("Which planet is the largest?", ["Jupiter", "Saturn", "Neptune", "Uranus"], 0),
    ("How many moons does Mars have?", ["None", "One", "Two", "Four"], 2),
]


async def seed(db) -> None:
    from app.models import (
        AIModel,
        Document,
        Flashcard,
        FlashcardDeck,
        FlashcardReview,
        Lecture,
        Question,
        Setting,
        StudySession,
        Subject,
        Test,
        TestConfig,
    )

    async def add(row):
        db.add(row)
        await db.flush()
        return row

    # Own models, so a change of the app's default models touches no test
    models = [
        await add(AIModel(name=name, openrouter_id=model_id, description=description))
        for model_id, name, description in MODELS
    ]
    model = models[0]
    db.add(Setting(key="default_ai_model_id", value=str(model.id)))
    db.add(Setting(key="verification_model", value=models[1].openrouter_id))

    # ----- Documents: a guide, objectives and a book with two chapters
    async def document(title, doc_type, content, **extra):
        return await add(
            Document(title=title, doc_type=doc_type, content=content, created_at=ago(30), **extra)
        )

    guide = await document(
        "Planets study guide", "study_guide", "The solar system has eight planets."
    )
    await document(
        "Astronomy exam objectives", "exam_objectives", "Name the planets in order from the Sun."
    )
    book = await document("Handbook of the night sky", "study_guide", "# Stars\n\n# Galaxies")
    for title in ("Stars", "Galaxies"):
        await document(title, "study_guide", f"# {title}", parent_document_id=book.id)

    # ----- Subjects and lectures
    astronomy = await add(
        Subject(
            title="Basic Astronomy",
            description="Planets, stars and galaxies",
            ai_model_id=model.id,
            document_ids=[guide.id],
            created_at=ago(30),
        )
    )
    geography = await add(
        Subject(title="World Geography", description="Capitals and rivers", created_at=ago(20))
    )
    await add(
        Lecture(
            subject_id=astronomy.id,
            title="The inner planets",
            content=LECTURE,
            created_at=ago(6),
            updated_at=ago(6),
        )
    )

    # ----- Decks. Cards are (front, back, state, interval in days, due in days)
    async def deck(title, description, subject, cards, created):
        row = await add(
            FlashcardDeck(
                title=title,
                description=description,
                subject_id=subject.id if subject else None,
                ai_model_id=model.id,
                document_ids=[],
                created_at=created,
            )
        )
        result = []
        for front, back, state, interval, due in cards:
            result.append(
                await add(
                    Flashcard(
                        deck_id=row.id,
                        front=front,
                        back=back,
                        state=state,
                        interval_days=interval,
                        repetitions=3 if state == "review" else 0,
                        next_review_at=None if state == "new" else ago(-due),
                        last_reviewed_at=None if state == "new" else ago(interval),
                        source_type="manual",
                        created_at=created,
                    )
                )
            )
        return row, result

    planets, planet_cards = await deck(
        "Planets",
        "Facts about the solar system",
        astronomy,
        [
            ("Which planet is known as the Red Planet?", "Mars", "review", 5, -1),
            ("Which planet has the Great Red Spot?", "Jupiter", "review", 10, 4),
            ("Which planet spins on its side?", "Uranus", "review", 30, 20),
            ("What is the third planet from the Sun?", "Earth", "new", 0, 0),
            ("Which planet has the brightest rings?", "Saturn", "new", 0, 0),
        ],
        ago(25),
    )
    capitals, capital_cards = await deck(
        "Capitals",
        None,
        geography,
        [
            ("What is the capital of Norway?", "Oslo", "review", 3, -1),
            ("What is the capital of Kenya?", "Nairobi", "new", 0, 0),
        ],
        ago(20),
    )
    await deck(
        "Rivers", "Nothing due", None, [("Longest river?", "The Nile", "review", 30, 25)], ago(18)
    )
    # Stored, so opening the explanation needs no AI call
    mars = planet_cards[0]
    mars.ai_explanation = "Iron oxide in the soil of Mars gives the planet its red colour."
    mars.ai_explanation_material = "none"

    # ----- Reviews: two weeks of history, a streak of three days before today
    def review(card, days, rating, state="review", session=None):
        db.add(
            FlashcardReview(
                card_id=card.id,
                session_id=session,
                rating=rating,
                time_taken_ms=3000 + 500 * rating,
                state_before=state,
                interval_before=1,
                reviewed_at=ago(days),
            )
        )

    session = await add(
        StudySession(
            deck_id=planets.id,
            started_at=ago(1, hours=1),
            completed_at=ago(1),
            cards_reviewed=4,
            cards_again=1,
            cards_good=2,
            cards_easy=1,
            total_time_ms=150_000,
            study_date=ago(1).date(),
        )
    )
    for days in (13, 11, 10, 8, 5):
        for card in planet_cards[:3]:
            review(card, days, 3)
    # Four lapses: "Needs attention"
    for days in (12, 9, 6, 2):
        review(planet_cards[1], days, 1)
    for days in (3, 2):
        review(capital_cards[0], days, 3)
    for card, rating in zip([*planet_cards[:3], planet_cards[0]], (3, 1, 4, 3), strict=True):
        review(card, 1, rating, session=session.id)

    # ----- Tests: completed, in progress and not started
    async def practice_test(title, status, answers, created, subject):
        config = await add(
            TestConfig(
                title=title,
                num_questions=len(QUESTIONS),
                num_choices=4,
                ai_model_id=model.id,
                document_ids=[],
                subject_id=subject.id if subject else None,
                created_at=created,
            )
        )
        correct = sum(a == q[2] for a, q in zip(answers, QUESTIONS, strict=True))
        done = status == "completed"
        test = await add(
            Test(
                config_id=config.id,
                status=status,
                started_at=None if status == "generated" else created,
                completed_at=created if done else None,
                score=round(100 * correct / len(QUESTIONS)) if done else None,
                correct_answers=correct if done else None,
                total_questions=len(QUESTIONS),
                created_at=created,
            )
        )
        for number, ((text, choices, right), answer) in enumerate(
            zip(QUESTIONS, answers, strict=True), start=1
        ):
            db.add(
                Question(
                    test_id=test.id,
                    question_number=number,
                    question_text=text,
                    choices=[{"index": i, "text": choice} for i, choice in enumerate(choices)],
                    correct_answer=right,
                    explanation=f"The correct answer is {choices[right]}.",
                    user_answer=answer,
                    is_correct=answer == right if done else None,
                )
            )

    await practice_test("Planets check", "completed", [1, 0, 0], ago(7), astronomy)
    await practice_test("Solar system basics", "in_progress", [1, None, None], ago(2), astronomy)
    await practice_test("Planets final", "generated", [None, None, None], ago(1), None)

    db.add(
        TestConfig(
            title="Quick quiz",
            num_questions=5,
            num_choices=3,
            ai_model_id=model.id,
            document_ids=[guide.id],
            is_template=True,
            custom_prompt="Keep the questions short.",
            created_at=ago(15),
        )
    )
    await db.commit()


def build_app():
    from fastapi import Response
    from fastapi.responses import FileResponse
    from sqlalchemy import delete

    from app.auth_middleware import session_cookie
    from app.config import get_settings
    from app.database import Base, async_session, engine
    from app.main import app
    from app.models import AuthSession, User
    from app.services import auth, db_backup, openrouter
    from app.services.passwords import Attempts, hash_password

    freeze_clock()
    # The daily backup would show up in the settings in the middle of a long run
    db_backup.FIRST_BACKUP_DELAY_SECONDS = 24 * 60 * 60

    # Made-up prices, so the app never asks OpenRouter for the real list
    openrouter._model_cache.data = {
        model_id: {
            "id": model_id,
            "name": name,
            "context_length": 1_000_000,
            "pricing": {"prompt": "0.000001", "completion": "0.000004"},
        }
        for model_id, name, _ in MODELS
    }
    openrouter._model_cache.expires = datetime.max

    @app.post("/e2e/reset")
    async def reset(response: Response) -> dict[str, bool]:
        async with engine.begin() as conn:
            await conn.run_sync(Base.metadata.drop_all)
            await conn.run_sync(Base.metadata.create_all)
        auth.attempts = Attempts()
        async with async_session() as db:
            await seed(db)
            db.add(User(id=1, username="demo", password_hash=await hash_password(PASSWORD)))
            await db.commit()
            token = await auth.sign_in(db, "e2e", username="demo", password=PASSWORD)
        response.headers["Set-Cookie"] = session_cookie(token, secure=False)
        return {"ok": True}

    @app.post("/e2e/auth")
    async def end_auth(account: bool = True) -> dict[str, str]:
        """End all sessions, or remove the account too; the setup code."""
        async with async_session() as db:
            await db.execute(delete(AuthSession))
            if not account:
                await db.execute(delete(User))
            await db.commit()
            await auth.prepare_setup(db, get_settings().database_path)
        return {"code": auth.setup_code._code or ""}

    # Looked up by name, so a request never reaches any other file
    files = {file.relative_to(DIST).as_posix(): file for file in DIST.rglob("*") if file.is_file()}

    @app.get("/{path:path}")
    async def frontend(path: str) -> FileResponse:
        return FileResponse(files.get(path, DIST / "index.html"))

    return app


if __name__ == "__main__":
    import uvicorn

    # Playwright stops the server with SIGINT (see playwright.config.ts)
    with (
        contextlib.suppress(KeyboardInterrupt),
        tempfile.TemporaryDirectory(prefix="scio-e2e-") as directory,
    ):
        isolate(directory)
        uvicorn.run(build_app(), host="127.0.0.1", port=int(sys.argv[1]), log_level="warning")
