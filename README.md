<p align="center"><img src="frontend/public/favicon.svg" alt="Scio logo" width="160"></p>
<h1 align="center">Scio</h1>
<p align="center"><b>Your AI learning hub for practice tests and flashcards</b></p>

![Scio dashboard (demo data)](assets/screenshot.png)

> [!NOTE]
> Personal project, built with AI coding agents under my supervision. Review the code carefully before you use it.

## Table of Contents

- [Overview](#overview)
- [Features](#features)
- [Quick Start](#quick-start)
- [Usage](#usage)
- [Account](#account)
- [API keys for other programs](#api-keys-for-other-programs)
- [Configuration](#configuration)
- [Releases and updates](#releases-and-updates)
- [Development](#development)
- [API Endpoints](#api-endpoints)
- [Tech Stack](#tech-stack)
- [Troubleshooting](#troubleshooting)
- [Status](#status)
- [License](#license)
- [Contributing](#contributing)

## Overview

Your AI Learning Hub. Upload study materials, generate practice tests, create flashcards, and organize your learning journey with AI-powered tools.

![Scio](https://img.shields.io/badge/AI-Powered-blue)
![Docker](https://img.shields.io/badge/Docker-Ready-blue)
![Python](https://img.shields.io/badge/Python-3.15-green)
![React](https://img.shields.io/badge/React-19-blue)

## Features

- 📚 **Document Management** - Upload PDFs, DOCX, TXT, or paste text directly
- 🤖 **Multiple AI Models** - Choose from GPT-6.1, Claude, Gemini and more via OpenRouter, or use your Claude or ChatGPT subscription
- 📝 **Practice Tests** - Generate customizable tests with AI-powered questions
- 🎴 **Flashcards** - Create and study flashcards with spaced repetition; study everything that is due at once, one deck, or several decks together; practice one or more decks before an exam without changing your schedule; cards you keep forgetting are marked as difficult; next to the answer, ask the AI to explain the answer from your deck material and chat about it, or fix the card on the spot
- 📁 **Subject Organization** - Organize your learning materials by subject
- ✏️ **Lecture Notes** - Take notes per subject, let the AI tidy them up, and create tests and flashcards from them
- 📊 **Progress Tracking** - Track your learning progress and performance
- 🌍 **German and English** - Chosen per device
- 🌗 **Light/Dark Theme** - Follows your system setting, or always light or dark on this device
- 💾 **Automatic Backups** - Daily snapshot backups of the database, keep 14; the settings show the last one
- 🐳 **Single Container** - Easy deployment with Docker

## Quick Start

### Prerequisites

- Docker and Docker Compose
- For AI generation: an OpenRouter API key ([Get one here](https://openrouter.ai/keys)), or a Claude or
  ChatGPT subscription (connected in the app under **Settings → AI providers**)

### 1. Clone and Configure

```bash
# Clone the repository
git clone <your-repo-url>
cd scio

# Copy Docker Compose template
cp docker-compose.yml.template docker-compose.yml

# Folder for the optional Claude subscription (data/ and uploads/ exist already)
mkdir -p claude

# Create environment file
cp env.example .env

# Edit .env: add your OpenRouter API key, or leave it empty and set up AI in the app
nano .env
```

### 2. Run with Docker

```bash
# Build and start
docker compose up -d

# View logs
docker compose logs -f
```

### 3. Access the App

Open [http://localhost:8001](http://localhost:8001) in your browser. Scio needs Chrome 123, Safari 17.5,
Firefox 128 or newer. It asks you to create your [account](#account) first; the
one-time code for that is in a file on the server.

#### Behind a reverse proxy (Traefik, nginx, Caddy)

The proxy must preserve the public `Host` header (Traefik does by default). Nothing else is
needed; `X-Forwarded-*` headers are ignored. The `Origin` header must pass through as well,
because Scio saves nothing without it.

## Usage

### 1. Add Study Materials

Navigate to **Documents** and upload your study materials:
- **Exam Objectives** - Official exam topics and requirements
- **Study Guides** - Notes, textbooks, course materials
- **Example Questions** - Sample questions with answers

Supported formats: PDF, DOCX, TXT, Markdown

### 2. Configure AI Models

Go to **Settings → AI models** to enable/disable models or add new ones. Default models include:
- GPT-6.1 Sol
- Claude Sonnet 5.5
- Gemini 3.8 Flash
- Claude Haiku 5.5
- MiMo V2.6 Pro

### 3. Create a Test

Click **+** on the Dashboard and choose **New practice test**, then:
1. Select which documents to use as context
2. Choose the AI model
3. Set number of questions (5-60, default 10)
4. Set number of choices (3-6, default 4)
5. Generate!

You'll see live progress while the AI generates; you can cancel long-running generations.

### 4. Take the Test

- Answer questions at your own pace
- Navigate freely between questions
- Submit when ready

### 5. Review Results

After submission, see:
- Your score and performance summary
- Each question with correct/incorrect indicators
- AI-generated explanations for answers

## Account

Scio has one account. Nothing opens without signing in, except the health check at
`/api/health`; other programs need an [API key](#api-keys-for-other-programs).

1. Read the one-time code on the server. It is only in this file, never in the log,
   and the file disappears once the account exists:

   ```bash
   docker compose exec scio cat /app/data/setup-code
   ```

2. Open Scio and create the account with the code, a user name and a password of at
   least 10 characters. Every start writes a new code while there is no account.
3. Sign in once on every device. You stay signed in as long as you open Scio there at
   least every 90 days.

Forgot the password? This asks for a new one and signs out every device:

```bash
docker compose exec scio python -m app.tools.reset_password
```

After five wrong attempts there is a pause of one minute. The sign-in belongs to the
address: under another one (IP address, name, HTTPS) you sign in once more.

If the sign-in expires while a page is open, Scio asks for it over that page. Flashcard
ratings and lecture notes wait on the device meanwhile. Restoring an old backup of the
database also restores the password and the sign-ins of that time. Signing in does not
make Scio fit for the open internet: keep it in your private network.

## API keys for other programs

Other programs never get your password, but a key each. Create it under **Settings →
API keys** and copy it right away: it is shown only once, and Scio stores
only its hash. You see when each key was last used and can revoke it with immediate effect.

The Obsidian plugin needs a key from its version 0.2.0 on. A key can only read, and only this:

| Address | What | Used by |
|---------|------|---------|
| `GET /api/flashcards/streak` | Due cards, daily goal and streak | life-hub |
| `GET /api/flashcards/decks` | Decks with their numbers | life-hub |
| `GET /api/flashcards/decks/{id}/cards` | Cards of a deck with question and answer | an assistant that quizzes you |
| `GET /api/subjects` | Subjects | life-hub, Obsidian plugin |
| `GET /api/subjects/{id}/lectures`, `GET /api/lectures/{id}` | Lecture notes | Obsidian plugin |
| `GET /api/lectures/{id}/images/{name}` | Pictures in lecture notes | Obsidian plugin |
| `GET /openapi.json` | Description of the API | |

The program sends it as `Authorization: Bearer scio_…`, best over HTTPS or Tailscale,
because it can be read on the way otherwise. A key counts instead of the sign-in of a
browser, never in addition to it.

| Answer | Meaning |
|--------|---------|
| `401` `invalid_key` | The key is wrong, empty or revoked |
| `401` `not_signed_in` | No key was sent |
| `403` `session_required` | A key cannot be used here |

Keys stay valid when you change the password. Restoring an old backup also brings back
keys that were revoked since.

## Configuration

### Environment Variables

| Variable | Description | Required |
|----------|-------------|----------|
| `OPENROUTER_API_KEY` | Your OpenRouter API key (only needed for AI generation). A key saved under **Settings → AI providers** takes priority. | No |
| `DEBUG` | Enable debug mode (default: false) | No |
| `APP_NAME` | Title in the API description (default: "Scio") | No |
| `TZ` | Time zone for study days, e.g. `Europe/Berlin`. A study day runs from 04:00 to 04:00 local time: cards due "tomorrow", the daily new-card limit and the streak follow it. Without `TZ` (or with an unknown name) study days run in UTC, even on a dev host set to local time. | No |
| `BACKUP_DIR` | Folder for the daily database backups, e.g. a mounted folder on another device (default: `backups` next to the database). See [Backups](#backups). | No |

With Docker, `.env` only passes `OPENROUTER_API_KEY` on to Scio. Set the other variables under
`environment:` in `docker-compose.yml`, then run `docker compose up -d`.

### Data Persistence

The app stores data in three directories (mounted as Docker volumes):
- `./data/` - SQLite database + automatic backups
- `./uploads/` - Uploaded document files
- `./claude/` - Claude Code CLI and its sign-in (only for the Claude subscription, confidential)

### Running without root

Scio runs as user 1000; `docker-compose.yml.template` also takes away all special
rights and makes the file system read-only. The three directories must belong to
that user. If your user ID (`id -u`) is not 1000, put your own IDs in `user:`.

An installation that ran as root (without `user:` in its `docker-compose.yml`) does
not start with 0.24.0 or newer until the directories belong to user 1000. Nothing
is lost. Stop Scio, change the owner, and copy the lines from `user:` to
`no-new-privileges:true` from the template into your `docker-compose.yml`:

```bash
docker compose stop scio
docker compose run --rm --no-deps --user root --cap-add CHOWN --cap-add DAC_READ_SEARCH \
  --entrypoint chown scio -Rh 1000:1000 /app/data /app/uploads /app/claude
# edit docker-compose.yml, then:
docker compose up -d scio
```

To keep running as root instead, set `user: "0:0"`. Files created as root need the
`chown` before the next switch, and so does a restored old backup. If
Scio cannot write to `data/` or `uploads/`, it does not start, and its log names
the folder and this command.

### Backups

The app creates automatic daily backups of the database (about a minute after
startup, then every 24 hours) into `data/backups/`. Each backup is a consistent
snapshot named `scio-backup-YYYYMMDD-HHMMSS.db`, verified with an integrity
check, and the 14 most recent backups are kept. **Settings → Backup** shows
the last one and whether it failed, and makes one right away (API:
`GET` and `POST /api/settings/backups`).

To keep them on another device, mount a folder of it on the server, make it
writable for user 1000 (or your `user:`), and enable the two lines for
`/backups` in `docker-compose.yml` (see `docker-compose.yml.template`). Earlier
backups stay in `data/backups/`; Scio no longer lists or removes them. If the
folder is missing, full or not writable, Scio keeps running without that backup,
shows the reason in the settings and tries again a day later. Check once that
"Back up now" puts a file on the other device: if the device is
not mounted, the server may silently write to its own disk instead.

In addition, the first start of another version copies the database before it is
changed, as `scio-before-<version>-YYYYMMDD-HHMMSS.db`, always in `data/backups/`; the 3
newest are kept. If this copy fails, for example because the disk is full, Scio
starts with a warning in the log; only a version that changes the structure of the
database does not start then.

To restore one of these files, stop Scio, move `scio.db`, `scio.db-wal` and
`scio.db-shm` out of `data/`, and copy the backup to `data/scio.db`. Uploaded
files and images are not part of it.

To backup your data manually:
```bash
# Stop the container
docker compose down

# Copy data directories
cp -r data/ backup/data/
cp -r uploads/ backup/uploads/
```

## Releases and updates

Published versions are listed in [GitHub Releases](https://github.com/SG303/scio/releases)
and [CHANGELOG.md](CHANGELOG.md). When a new version is merged to `main` and all
checks pass, CI publishes the Docker image as `ghcr.io/sg303/scio:X.Y.Z` and
`ghcr.io/sg303/scio:X.Y` (newest patch of that minor version). There is no
`v` prefix and no maintained `latest` tag; versions up to 0.15.0 exist only as `vX.Y.Z`.
The Compose template builds locally; it does not automatically follow releases.
See [RELEASING.md](RELEASING.md) for versioning, release preparation, publication,
backups, updates and rollback instructions for maintainers and AI agents.

## Development

### Local Development Setup

```bash
# Backend (uv installs the locked dependencies into backend/.venv)
cd backend
uv sync
uv run uvicorn app.main:app --reload --port 8000

# Backend tests and lint
uv run pytest
uv run ruff check && uv run ruff format --check

# Frontend (in another terminal)
cd frontend
npm install
npm run dev        # Vite dev server on port 3000, API proxied to port 8000
npm test           # Vitest unit tests
npm run typecheck
npm run lint
npx playwright install --only-shell chromium   # once, for the browser tests
npm run test:e2e     # main flows in a real browser, with sample data
npm run test:visual  # compares pages with reference images (needs Docker)
```

### Project Structure

```
scio/
├── Dockerfile              # Multi-stage Docker build
├── docker-compose.yml.template  # Docker Compose template
├── backend/
│   ├── pyproject.toml      # Backend dependencies (uv)
│   ├── uv.lock
│   └── app/
│       ├── main.py         # FastAPI application
│       ├── models.py       # Database models
│       ├── routers/        # API endpoints
│       ├── services/       # Business logic
│       └── schemas/        # Pydantic schemas
└── frontend/
    ├── package.json
    ├── e2e/                # Browser tests and reference images
    └── src/
        ├── App.tsx
        ├── pages/          # Page components
        ├── components/     # UI components
        └── services/       # API client
```

## API Endpoints

| Endpoint | Method | Description |
|----------|--------|-------------|
| `/api/auth/session` | GET | Whether this browser is signed in |
| `/api/auth/setup`, `/api/auth/login`, `/api/auth/logout` | POST | Create the account / sign in / sign out |
| `/api/auth/password` | POST | Change the password |
| `/api/auth/sessions/others` | DELETE | Sign out all other devices |
| `/api/auth/keys`, `/api/auth/keys/{id}` | GET, POST, DELETE | List, create and revoke API keys |
| `/api/health` | GET | Health check: status and version, `503` if the database does not respond |
| `/api/documents` | GET, POST | List / create documents |
| `/api/documents/{id}` | GET, PUT, DELETE | Get / update / delete a document |
| `/api/documents/upload` | POST | Upload a document file (PDF, DOCX, TXT, MD) |
| `/api/models` | GET, POST | List / create AI models (`?enabled_only=true`) |
| `/api/models/{id}` | GET, PUT, DELETE | Get / update / delete an AI model (delete refused with 409 while still referenced by a config, deck or subject, or as the default model) |
| `/api/documents/{id}/chapters/detect` | POST | Find the chapters of a book |
| `/api/documents/{id}/chapters` | POST | Split a document into chapters |
| `/api/providers/openrouter` | GET, PUT, DELETE | Show, save and remove the OpenRouter key |
| `/api/providers/claude`, `/api/providers/claude/…` | GET, POST | Claude subscription: status, install, sign in and out, usage |
| `/api/providers/chatgpt`, `/api/providers/chatgpt/…` | GET, POST | ChatGPT subscription: status, sign in and out |
| `/api/settings` | GET, PUT | Get / update app settings |
| `/api/settings/backups` | GET, POST | List database backups / create a backup now |
| `/api/tests/configs` | GET, POST | List / create test configs |
| `/api/tests/configs/{id}` | PATCH, DELETE | Update / delete a config |
| `/api/tests/configs/{id}/scores` | GET | Score history for a config |
| `/api/tests/templates` | GET | List test templates |
| `/api/tests/templates/{id}` | GET, PUT, DELETE | Get / update / delete a template |
| `/api/tests/create-and-generate` | POST | Create a config and generate the test in one call |
| `/api/tests/generate/{config_id}` | POST | Generate a test from a config |
| `/api/tests` | GET | List tests |
| `/api/tests/{id}` | GET, DELETE | Get test details / delete a test |
| `/api/tests/{id}/start` | POST | Start a test |
| `/api/tests/{id}/answer` | POST | Submit an answer |
| `/api/tests/{id}/submit` | POST | Submit a test for grading |
| `/api/tests/{id}/questions/{question_id}/verify` | POST | AI-based verification of a question |
| `/api/flashcards/decks` | GET, POST | List / create flashcard decks |
| `/api/flashcards/decks/{id}` | GET, PUT, DELETE | Get / update / delete a deck |
| `/api/flashcards/decks/{id}/cards` | GET, POST | List / create cards |
| `/api/flashcards/decks/{id}/generate` | POST | Generate cards for a deck |
| `/api/flashcards/decks/{id}/study` | GET | Get the SM-2 study queue |
| `/api/flashcards/decks/{id}/stats` | GET | Per-deck statistics |
| `/api/flashcards/decks/{id}/incomplete-session` | GET | Check for a resumable study session |
| `/api/flashcards/decks/{id}/export` | POST | Export a deck as Anki `.apkg` or CSV |
| `/api/flashcards/decks/{id}/import` | POST | Import cards from CSV |
| `/api/flashcards/study?deck_ids=1&deck_ids=2` | GET | Mixed study queue across several decks |
| `/api/flashcards/incomplete-session?deck_ids=1&deck_ids=2` | GET | Check for a resumable mixed study session |
| `/api/flashcards/practice?deck_ids=1&filter=weak` | GET | Cards for a read-only practice round (`all`, `weak`, `due_soon`; one or more decks) |
| `/api/flashcards/practice/counts?deck_ids=1` | GET | How many cards each practice filter would pick |
| `/api/flashcards/create-and-generate` | POST | Create a deck and generate cards in one call |
| `/api/flashcards/cards/{id}` | PUT, DELETE | Update / delete a card |
| `/api/flashcards/cards/{id}/review` | POST | Submit an SM-2 review rating |
| `/api/flashcards/cards/{id}/explanation` | POST | AI explanation of a card (stored; `regenerate` replaces it) |
| `/api/flashcards/cards/{id}/explanation/ask` | POST | Answer a follow-up question about a card (chat is not stored) |
| `/api/flashcards/sessions` | POST | Start a study session (`deck_id`, or `deck_ids` for a mixed session) |
| `/api/flashcards/sessions/{id}` | GET | Get a study session |
| `/api/flashcards/sessions/{id}/complete` | POST | Complete a study session |
| `/api/flashcards/stats` | GET | Global flashcard statistics |
| `/api/flashcards/analytics` | GET | Aggregated learning analytics |
| `/api/flashcards/streak` | GET | Study streak and daily goal |
| `/api/flashcards/from-test/{test_id}` | POST | Create a flashcard deck from a test |
| `/api/subjects` | GET, POST | List / create subjects |
| `/api/subjects/{id}` | GET, PUT, DELETE | Get / update / delete a subject; by default its test configs and decks are only unlinked, with `?cascade=true` they are deleted with it (refused with 409 while it has lecture notes) |
| `/api/subjects/{id}/lectures` | GET, POST | List / create lecture notes |
| `/api/lectures/{id}` | GET, PATCH, DELETE | Get / update / delete lecture notes |
| `/api/lectures/{id}/format` | POST | Let the AI format lecture notes |
| `/api/lectures/{id}/images`, `/api/lectures/{id}/images/{name}` | POST, GET | Add / get pictures of lecture notes |
| `/api/subjects/{id}/generate-test` | POST | Generate a test for a subject |
| `/api/subjects/{id}/generate-flashcards` | POST | Generate flashcards for a subject |
| `/api/subjects/{id}/test-configs/{config_id}/add-questions` | POST | Add AI questions to an existing test |
| `/api/subjects/{id}/decks/{deck_id}/add-cards` | POST | Add AI cards to an existing deck |
| `/api/generation/progress/{token}` | GET | Poll AI generation progress |
| `/api/generation/progress/{token}/cancel` | POST | Request generation cancellation |

## Tech Stack

- **Backend**: FastAPI, SQLAlchemy, SQLite, aiosqlite
- **Frontend**: React 19, TypeScript, Tailwind CSS 4, TanStack Query
- **AI**: OpenRouter API (access to multiple LLM providers), or a Claude or ChatGPT subscription
- **Theming**: Shared design tokens (`frontend/src/tokens.css`), light and dark; the choice is stored in localStorage (`scio-theme`)
- **Container**: Docker with multi-stage build

## Troubleshooting

### Scio asks to sign in and you cannot
See [Account](#account): the first account needs the one-time code from the server, and
one command there sets a new password.

### Scio does not start
`docker compose logs` names the reason in its last lines, for example a folder it
cannot write to (see [Running without root](#running-without-root)) or a full disk
before an update.

### "OpenRouter API key is not configured"
Save a key under **Settings → AI providers**, or make sure your `.env` file contains a valid
`OPENROUTER_API_KEY`.

### "Failed to generate test"
- Check your OpenRouter API key has credits
- Try a different AI model
- Check the Docker logs: `docker compose logs`

### Document parsing errors
- Ensure the file isn't corrupted
- Try converting to TXT/Markdown format
- Check file size (very large files may fail)

## Status

Personal project, built with AI coding agents under my supervision. There is
no support and no stability guarantee; review the code carefully before you
rely on it. See [LICENSE](LICENSE) for the warranty terms.

## License

MIT License - feel free to use and modify for personal use.

## Contributing

Contributions welcome! Please open an issue or PR.

