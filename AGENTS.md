# Scio

Personal learning web app ("Your AI Learning Hub"): AI-generated flashcards
and practice quizzes for exam preparation, with SM-2 spaced repetition for
flashcards. Cards and questions are generated through the OpenRouter API with
freely selectable models, or through the owner's Claude or ChatGPT
subscription. Runs as a Docker container in the local network or via
Tailscale. Public repo.

Follows the SG303 baseline v2 (`sgstack/global/AGENTS.md`,
`sgstack/baseline/tools.md`). If you cannot read those: work on a branch,
open a PR, merge only with green checks (squash); never commit secrets or
personal data; English for everything in the repo; talk to me in German.
Keep this file and [docs/architecture.md](docs/architecture.md) current.

**Key constraints:**

- **Single-user project.** One account, no multi-user features: intended, not
  forgotten. Do not add user management. Signing in is optional until the
  owner explicitly says otherwise (`SIGN_IN_REQUIRED` in `services/auth.py`).
- The owner is **not a developer**: results must be verifiable by clicking in
  the UI, not through command-line output.
- Every OpenRouter call **costs the owner real money**. Build generation logic
  so that whole generations are not repeated unnecessarily (reuse partial
  results instead of discarding them).

## Tech stack

| Layer | Technology |
|-------|------------|
| Backend | FastAPI (async), SQLAlchemy 2.0 async, aiosqlite, Pydantic v2 (`backend/`, uv) |
| Frontend | React 19, TypeScript, Vite, TanStack Query v5, React Router v6, Tailwind 4 (tokens in `src/tokens.css`, theme in `src/index.css`), shadcn/ui (`frontend/`, npm) |
| Data | SQLite at `data/scio.db`, uploads in `uploads/` (both runtime, git-ignored) |
| AI | `backend/app/services/openrouter_client.py` routes every call (OpenRouter, Claude CLI, ChatGPT plan) |
| Deployment | Docker (multi-stage image), Docker Compose, GitHub Actions → ghcr.io |

Backend: endpoints in `app/routers/`, business and AI logic in
`app/services/`, Pydantic schemas in `app/schemas/`, idempotent migrations in
`app/migrations/` (run at startup from the `main.py` lifespan). Frontend:
pages in `src/pages/`, all fetch calls in `src/services/api.ts`, query keys
and shared constants in `src/lib/constants.ts`, generated shadcn code in
`src/components/ui/`.

## Commands

- Setup: `cd backend && uv sync` · `cd frontend && npm ci` · `cp env.example backend/.env`
  (`OPENROUTER_API_KEY` is only needed for AI generation)
- Run backend: `cd backend && uv run uvicorn app.main:app --reload --host 0.0.0.0 --port 8000`
  (without `DATABASE_PATH` in `.env` the DB is `backend/data/scio.db`)
- Run frontend: `cd frontend && npm run dev` (port 3000, API proxy in `vite.config.ts`)
- Docker (the owner's production setup): `cp docker-compose.yml.template docker-compose.yml`,
  then `docker compose build && docker compose up -d` (port 8001 → 8000,
  health check `/api/health`)
- Dependencies: backend only with `uv add` / `uv lock`, never pip.

## Definition of done (required before every commit)

| Check | Command |
|-------|---------|
| Backend lint | `cd backend && uv run ruff check && uv run ruff format --check` (`uv run ruff check --fix && uv run ruff format` fixes most findings) |
| Backend tests | `cd backend && uv run pytest` |
| Frontend type check | `cd frontend && npm run typecheck` |
| Frontend lint | `cd frontend && npm run lint` (existing warnings are known, see `eslint.config.js`, and do not block) |
| Frontend tests | `cd frontend && npm test` |
| Browser tests | `cd frontend && npm run test:e2e` (once before: `npx playwright install --only-shell chromium`) |
| Image comparison | `cd frontend && npm run test:visual` (needs Docker; only for changes that can affect how the frontend looks, including dependency updates) |
| Release metadata | `python3 scripts/release.py check` and `python3 -m unittest discover -s scripts -p 'test_*.py'` |
| Docker smoke test | `./scripts/docker-smoke.sh` builds the image and starts it without API keys, also hardened like the Compose template (only for Dockerfile/Compose changes and before releases) |
| Shell scripts | `shellcheck scripts/*.sh && shfmt -d scripts/*.sh` (only when they change) |

**Never commit while one of these checks is red.** In addition, the owner
checks every finished work package by using the app: deliver a one-line,
non-technical test instruction with every change ("Study 5 cards → after a
reload the resume prompt appears").

## Browser tests

`frontend/e2e/` (Playwright) runs the built frontend against the real backend.
`backend/tests/e2e_server.py` starts it on a temporary database with invented
sample data, a fixed time and no API key; every test starts with fresh data
and fails on console errors or requests to other hosts. Never point these
tests at real data or a real AI.

- Files are named `*.e2e.ts`, because Vitest picks up `*.test.ts` and `*.spec.ts`.
- Reference images are in `frontend/e2e/screenshots/`. They are only compared
  locally, with the browser from Playwright's Docker image. CI runs the
  behavior tests only: Dependabot updates Playwright (and with it the browser)
  on its own, which would turn that check red until someone renews the images.
- The CI job "Browser tests" is required for merging, and a release waits for it.
- For a change that can affect the look, run `npm run test:visual` on `main`
  first. If it already differs there (e.g. after a browser update), renew the
  images in a separate commit before you start.
- Up to 20 pixels per image may differ (noise between runs). Differences: `npx playwright show-report --host 0.0.0.0`. If a change is
  intended, renew only the affected images with
  `npm run test:visual -- -g <name> --update-snapshots` and look at them; every
  renewed image stays in the Git history.

## Database and migrations

1. SQLAlchemy `create_all` runs at startup (`init_db`) and creates missing
   tables. Hand-written migrations are only needed for **new columns on
   existing tables**; when the ORM gets new columns, always add the matching
   migration.
2. Migrations must be **idempotent** (`PRAGMA table_info` check before
   `ALTER TABLE`, "if table exists" check before `CREATE TABLE`). They run on
   every startup; an error blocks the whole app start.
3. SQLite has `PRAGMA foreign_keys` **off**, so dangling FKs happen silently.
   When deleting referenced rows (e.g. AI models), check the referencing
   objects explicitly.
4. Existing user databases are sacred: never "simplify" migrations with
   `DROP`/`RENAME` on data tables.
5. The first start of a version copies the database first
   (`services/startup.py`). A migration that changes data but adds no table or
   column must be made known there, or a failed copy would not stop the start.

## Conventions

- Commits: Conventional Commits (`feat:`, `fix:`, `docs:`, `refactor:`,
  `test:`, `chore:`). One commit = one logical change; do not mix refactoring
  and features.
- Backend: timestamps always timezone-aware via `utc_now()`; `logging`, never
  `print()`; aggregation queries (`select(func.count())`, `GROUP BY`) instead
  of loading objects, no N+1 loops over `db.execute`; request/response models
  as Pydantic schemas in `app/schemas/`, never inline; AI generation logic in
  `app/services/`, never in routers.
- Frontend: server state only through TanStack Query; after mutations,
  invalidate every affected query key; every mutation needs visible error
  handling (no silent `catch`). New UI uses the utility names mapped in
  `src/index.css` (`brand` is the colour of Scio, `primary` the main button; never raw colours), the shared components in `src/components/` (PageHeader,
  List/RowActions, LinkRow, Choices, ConfirmDialog, EmptyState, OptionCard …) and
  the colours from `lib/studyColors.ts`.
- Texts: every text the user sees is in `src/lib/i18n/de.ts` and `en.ts` with the
  same key and read as `t.area.key` while rendering, never in a constant of a
  module. German uses Swiss spelling ("ss", never "ß") and "du". Dates and
  numbers use `locale()`.
- Errors for the user are `ApiError` or `UserError` (`app/errors.py`) with a stable
  code and an English message; the German text goes to `lib/i18n/errors.de.ts`
  (a test compares both).

## Hard rules

Never break these; the reasons are in
[docs/architecture.md](docs/architecture.md).

- Do not add multi-user features, add dependencies without need, edit
  `components/ui/` by hand, change SM-2 constants without new tests, or move
  to another database system.
- **Answer keys:** discard invalid `correct_answer` indices with
  `logger.warning`; never clamp them (`max(0, min(...))`). A clamped key
  teaches a wrong answer as correct.
- **AI responses:** every call goes through `openrouter_client.py` with
  `response_format: json_object`. Repair regexes run only after a failed
  `json.loads` and only inside `"choices": [...]` arrays; never add global
  regex substitutions over the AI response.
- **Generation endpoints:** reads → AI call → persistence in one commit, so no
  write transaction is open during the AI call. A failed generation leaves no
  empty config or deck.
- **Claude subscription:** only through the official Claude Code CLI
  (`claude -p` with all tools off). Scio never reads, stores or forwards
  Claude tokens, and the CLI is not part of the Docker image. Never enable
  tools for `claude -p` without assessing the prompt-injection risk from
  uploaded documents.
- **Secrets:** ChatGPT tokens live only in `chatgpt-credentials.json` next to
  the DB (0600), never in the DB, logs or API responses. The API returns only
  the last 4 characters of the OpenRouter key.
- **Templates** are only copied, never linked; templates never get a
  `subject_id` or `lecture_ids`.
- **Lectures:** images only PNG/JPEG/GIF/WebP, never SVG. The AI formatter
  must discard its result when the set of image URLs changes; keep that
  check. Notes are never deleted implicitly.
- **Chapter splitting:** the AI never sees the whole book, and nothing is
  saved before the owner confirms the preview.
- **Signing in:** never set `SIGN_IN_REQUIRED` without the owner's explicit
  OK. New API routes are closed by themselves; only `OPEN_ROUTES` and, for API
  keys, `KEY_ROUTES` in `auth_middleware.py` are not. life-hub and the Obsidian
  plugin rely on the answers of `KEY_ROUTES`: only add fields. All requests of the frontend go through
  `request()` in `services/api.ts`, and nothing in the background opens the
  sign-in sheet. Never log the setup code, a password, a token or a key.
- **Cross-origin writes:** keep the Origin check on API mutations; `*` in
  `ALLOWED_ORIGINS` only enables CORS reads.
- The service worker never caches `/api/**`.
- Exam objectives stay freely deselectable in the wizard; do not force them.

Before you change the startup or the container user, signing in, scheduling, practice mode or problem cards, generation progress, offline study or the PWA, SQLite
settings, menus and subjects, the Claude or ChatGPT subscription, the
OpenRouter key, templates, exam objectives, lectures, chapter splitting, card explanations
or the cross-origin protection, read the matching section of
[docs/architecture.md](docs/architecture.md).

## Release

- Read [RELEASING.md](RELEASING.md) in full before release work.
- Document relevant changes under `## [Unreleased]` in `CHANGELOG.md`; do not
  bump versions for every change.
- `backend/app/VERSION` is the authoritative version; sync the frontend with
  `python3 scripts/release.py prepare X.Y.Z`. Prepare the version in the PR of
  the change. After the merge, `.github/workflows/tests.yml` runs all tests
  (browser tests included) and the Docker smoke test, then publishes GHCR image → tag `vX.Y.Z` → GitHub
  release. Never push a release tag by hand.
- **Merging a new version publishes it.** `cpm` or `yolo` on a user-visible
  change counts as a publication request: include the next version in the same
  PR (SemVer bump chosen from `Unreleased`). Otherwise change the version only
  on request. Never change existing tags or published release artifacts, and
  never reset user data automatically.

## Deviations from baseline

Entries marked *(fixed)* are exceptions from fixed rules of the app standard,
approved on 2026-12-29.

- app-standard, stack and styling: React, Tailwind and shadcn/ui, because every
  page uses them; the shared tokens feed the theme. Shape: everyday, calm;
  accent indigo.
- app-standard, database *(fixed)*: SQLAlchemy and idempotent migrations at
  every start instead of plain SQL and `user_version`, because they work and a
  rewrite brings nothing. The version that last ran them is in the settings
  table.
- app-standard, foreign keys *(fixed)*: `foreign_keys` stays off, because
  existing data may contain dangling references; deletes check them in code.
- app-standard, login *(fixed)*: the setup code is next to the database
  (`DATABASE_PATH`) instead of in `DATA_DIR`. API keys have no level to choose,
  because no route for keys writes.
- app-standard, security headers *(fixed)*: inline styles stay allowed in the
  Content Security Policy, because the note editor and the charts set them.
  Scripts stay strict.
- app-standard, API: `/api/` without `v1`, because life-hub and the Obsidian
  plugin use these addresses.
- app-standard, language: the choice is in the browser (`localStorage`) instead of
  a cookie, because the server renders no pages.
- app-standard, configuration and data: `DATABASE_PATH`, `UPLOADS_PATH` and
  three folders next to the Compose file instead of `DATA_DIR` and one volume,
  so existing installations keep working.
- `tool-canon`: the Python scripts in `scripts/` have no third-party
  dependencies, are tested with `unittest` and are not covered by the
  backend's uv project or ruff.
