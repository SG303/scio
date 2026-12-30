import asyncio
import logging
import sys
from pathlib import Path

# Configure logging
logging.basicConfig(
    level=logging.INFO,
    format="%(asctime)s - %(name)s - %(levelname)s - %(message)s",
    handlers=[logging.StreamHandler(sys.stdout)],
)
logger = logging.getLogger(__name__)

import os
from contextlib import asynccontextmanager
from urllib.parse import urlsplit

from fastapi import FastAPI, HTTPException, Request, Response
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import FileResponse, JSONResponse
from fastapi.staticfiles import StaticFiles
from sqlalchemy import text
from sqlalchemy.exc import SQLAlchemyError

from app.auth_middleware import AuthMiddleware, bearer_token
from app.config import get_settings
from app.database import async_session, init_db
from app.errors import ApiError
from app.migrations.add_document_chapters import migrate as migrate_document_chapters
from app.migrations.add_flashcard_explanation import migrate as migrate_flashcard_explanation
from app.migrations.add_flashcard_tables import migrate as migrate_flashcard_tables
from app.migrations.add_language_columns import migrate as migrate_language_columns
from app.migrations.add_lecture_formatting import migrate as migrate_lecture_formatting
from app.migrations.add_lecture_sources import migrate as migrate_lecture_sources
from app.migrations.add_new_card_order import migrate as migrate_new_card_order
from app.migrations.add_review_idempotency import migrate as migrate_review_idempotency
from app.migrations.add_session_deck_ids import migrate as migrate_session_deck_ids
from app.migrations.add_subjects_table import migrate as migrate_subjects_table
from app.migrations.add_template_fields import migrate as migrate_template_fields
from app.routers import (
    ai_models,
    documents,
    flashcards,
    generation,
    lectures,
    providers,
    subjects,
    tests,
)
from app.routers.ai_models import seed_default_models
from app.routers.auth import router as auth_router
from app.routers.settings import router as settings_router
from app.services import auth, claude_cli, db_backup, startup

settings = get_settings()
VERSION = Path(__file__).with_name("VERSION").read_text().strip()


async def _backup_loop():
    """Run one backup ~60s after startup, then every 24h. Each cycle
    logs its result; a failed cycle never stops the loop."""
    await asyncio.sleep(db_backup.FIRST_BACKUP_DELAY_SECONDS)
    while True:
        await db_backup.run_backup_cycle(settings.database_path)
        await asyncio.sleep(db_backup.BACKUP_INTERVAL_SECONDS)


@asynccontextmanager
async def lifespan(app: FastAPI):
    # Startup
    startup.check_writable(settings.database_path, settings.uploads_path, settings.claude_cli_home)
    db_backup.remove_partial_copies(db_backup.get_local_backup_dir(settings.database_path))
    # Copying and checking a large database takes a while
    await asyncio.to_thread(startup.copy_before_update, settings.database_path, VERSION)
    new_installation = startup.is_new_installation(settings.database_path)
    await init_db()

    # Run migrations to add any missing columns/tables
    migrate_template_fields()
    migrate_flashcard_tables()
    migrate_subjects_table()
    migrate_lecture_formatting()
    migrate_lecture_sources()
    migrate_language_columns()
    migrate_document_chapters()
    migrate_new_card_order()
    migrate_session_deck_ids()
    migrate_flashcard_explanation()
    migrate_review_idempotency()
    startup.remember_version(settings.database_path, VERSION)
    startup.remember_language(settings.database_path, new_installation)

    # Seed default AI models
    async with async_session() as db:
        await seed_default_models(db)
        await auth.prepare_setup(db, settings.database_path)

    backup_task = asyncio.create_task(_backup_loop())
    try:
        yield
    finally:
        # Shutdown: stop the backup scheduler cleanly
        backup_task.cancel()
        try:
            await backup_task
        except asyncio.CancelledError:
            pass
        await claude_cli.shutdown()


app = FastAPI(
    title=settings.app_name,
    description="Your AI Learning Hub - Generate practice tests, create flashcards, and organize your learning journey",
    version=VERSION,
    lifespan=lifespan,
    # The page at /docs loads scripts from another host. The description itself
    # stays at /openapi.json.
    docs_url="/docs" if settings.debug else None,
    redoc_url=None,
)

# What a page of Scio may load: only from Scio itself. Inline styles stay
# allowed, because the note editor and the charts set them; scripts stay strict.
CONTENT_SECURITY_POLICY = "; ".join(
    [
        "default-src 'self'",
        "style-src 'self' 'unsafe-inline'",
        "img-src 'self' data: blob:",
        "object-src 'none'",
        "base-uri 'none'",
        "form-action 'self'",
        "frame-ancestors 'none'",
    ]
)


@app.exception_handler(auth.AuthError)
async def auth_error(request: Request, error: auth.AuthError) -> JSONResponse:
    return JSONResponse(
        {"detail": error.message, "code": error.code, "params": error.params},
        status_code=error.status,
    )


@app.exception_handler(ApiError)
async def api_error(request: Request, error: ApiError) -> JSONResponse:
    return JSONResponse(
        {"detail": error.detail, "code": error.code, "params": error.params},
        status_code=error.status_code,
    )


# Innermost: a request from another site is refused before its session is read
app.add_middleware(AuthMiddleware)

# CORS middleware - configurable via ALLOWED_ORIGINS env var
# Parse comma-separated origins, or allow all if "*" is specified
cors_origins = [origin.strip() for origin in settings.allowed_origins.split(",") if origin.strip()]
# If "*" is in the list or list is empty, allow all origins (development mode)
if "*" in cors_origins or not cors_origins:
    cors_origins = ["*"]

app.add_middleware(
    CORSMiddleware,
    allow_origins=cors_origins,
    allow_credentials=cors_origins != ["*"],  # credentials require specific origins
    allow_methods=["*"],
    allow_headers=["*"],
)


@app.middleware("http")
async def protect_mutations(request: Request, call_next):
    """CORS alone does not block cross-origin form submissions."""
    if request.url.path.startswith("/api/") and request.method not in ("GET", "HEAD", "OPTIONS"):
        origin = request.headers.get("origin")
        # The host only: a proxy that ends HTTPS keeps it, the scheme is lost
        same_host = origin is not None and urlsplit(origin).netloc == request.headers.get("host")
        if origin is None:
            # Browsers always send it. Other programs have a key, which no other
            # site can make a browser send along.
            allowed = bearer_token(request.headers) is not None
        else:
            allowed = same_host or origin in [o for o in cors_origins if o != "*"]
        if not allowed:
            return JSONResponse(
                status_code=403,
                content={
                    "detail": "Writing needs the Origin header of this address"
                    if origin is None
                    else "Cross-origin writes are not allowed"
                },
            )
    response = await call_next(request)
    # No other site may show Scio in a frame and trick a click on a hidden button
    response.headers["X-Frame-Options"] = "DENY"
    if not request.url.path.startswith("/docs"):  # only with DEBUG, see above
        response.headers["Content-Security-Policy"] = CONTENT_SECURITY_POLICY
    response.headers["X-Content-Type-Options"] = "nosniff"
    response.headers["Referrer-Policy"] = "same-origin"
    return response


# Include API routers
app.include_router(auth_router)
app.include_router(documents.router)
app.include_router(ai_models.router)
app.include_router(tests.router)
app.include_router(flashcards.router)
app.include_router(subjects.router)
app.include_router(lectures.router)
app.include_router(settings_router)
app.include_router(providers.router)
# P6.2: progress polling for long-running AI generations
app.include_router(generation.router)


# Health check endpoint
@app.get("/api/health")
async def health_check(response: Response):
    """Used by the Docker health check: 503 if the database does not answer."""
    try:
        async with async_session() as db:
            # Reads the file, unlike a plain SELECT 1
            await db.execute(text("SELECT 1 FROM settings LIMIT 1"))
    except (SQLAlchemyError, OSError) as error:
        logger.error("Health check: the database does not answer: %s", error)
        response.status_code = 503
        return {"status": "error", "version": VERSION}
    return {"status": "ok", "version": VERSION}


# Registered after all real API routes so those keep matching first.
@app.api_route("/api/{rest_path:path}", methods=["GET", "POST", "PUT", "PATCH", "DELETE"])
async def api_fallback(rest_path: str) -> None:
    # unknown /api/* paths must return a real 404 instead of falling
    # through to the SPA catch-all below (which returns HTTP 200)
    raise HTTPException(status_code=404, detail="Not Found")


# Serve frontend static files in production
# The frontend build will be copied to /app/static
static_dir = "/app/static"
if os.path.exists(static_dir):
    app.mount("/assets", StaticFiles(directory=f"{static_dir}/assets"), name="assets")

    @app.get("/{full_path:path}")
    async def serve_frontend(full_path: str):
        # P5.3b: path-traversal guard — only serve files that really live
        # inside the static directory (blocks ../ escapes and absolute paths)
        static_root = os.path.realpath(static_dir)
        file_path = os.path.realpath(os.path.join(static_root, full_path))
        if file_path.startswith(static_root + os.sep):
            if os.path.isfile(file_path):
                return FileResponse(file_path)
        elif file_path != static_root:
            raise HTTPException(status_code=404, detail="Not Found")

        # Serve index.html for all other routes (SPA routing)
        index_path = f"{static_dir}/index.html"
        if os.path.exists(index_path):
            return FileResponse(index_path)
        raise HTTPException(status_code=404, detail="Frontend not found")


if __name__ == "__main__":
    import uvicorn

    uvicorn.run(app, host="0.0.0.0", port=8000)
