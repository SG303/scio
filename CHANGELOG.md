# Changelog

All notable changes to Scio are documented in this file.
The format follows [Keep a Changelog](https://keepachangelog.com/en/1.1.0/)
and uses [Semantic Versioning](https://semver.org/).

## [Unreleased]

## [v0.24.0] - 2026-12-30

### Added

- API keys also read the cards of a deck (`GET /api/flashcards/decks/{id}/cards`), for
  example for an assistant that quizzes you. This includes keys you already have.
  Rating, editing, deleting and explaining cards stay closed to keys.

### Changed

- **Signing in is required.** Without it Scio only shows the sign-in page, or the
  setup while there is no account. Devices that are signed in notice nothing.
- Other programs need an API key, also for reading. Writing without a key needs the
  `Origin` header, which every browser sends.
- The Docker image runs as user 1000 instead of root.

### Fixed

- A page opened without a connection stays open when the connection returns and the
  sign-in has expired: studying goes on, and signing in happens over it.

### Upgrade notes

- **Sign in on your devices before the update**, or do it afterwards on the sign-in
  page. No account yet: Scio asks for one, with the one-time code from
  `docker compose exec scio cat /app/data/setup-code`. Forgot the password:
  `docker compose exec scio python -m app.tools.reset_password`.
- **Programs that read from Scio** (life-hub, the Obsidian plugin from 0.2.0, your own
  scripts) get `401` until they have a key from Settings → API keys.
- **Installations that ran as root**, without `user:` in `docker-compose.yml`, stop with
  a message until the folders belong to user 1000. Before the update:

  ```bash
  docker compose stop scio
  docker compose run --rm --no-deps --user root --cap-add CHOWN --cap-add DAC_READ_SEARCH \
    --entrypoint chown scio -Rh 1000:1000 /app/data /app/uploads /app/claude
  ```

  Installations with `user:`, like in the template since 0.19.0, change nothing.
- **Going back** to 0.23.1 works with the data of this version. Account, sign-ins and
  keys stay; Scio then opens without signing in again.

## [v0.23.1] - 2026-12-30

### Fixed

- Long names without spaces, for example of files, no longer make a page or a dialog
  wider than the phone.
- Page titles no longer break inside a word on a phone: a button without room beside
  the title moves below it.

## [v0.23.0] - 2026-12-30

### Added

- Scio speaks German and English, including the messages of the server. Choose the
  language per device under Settings → Language.
- "Study" on the start page begins at once with everything that is due, across all
  decks. A subject does the same for its own decks.
- Settings show when the last backup ran and whether it failed. You can also back up
  right away there.

### Changed

- Every page is calmer: one large number or a list, no frames, and one row per topic
  with a short answer. Less used actions are one tap away in the opened entry.
- While studying, the answer appears below the question instead of on the back of the
  card, and the ratings are always at the bottom. Taking a test fills the whole page.
- Tap a card in a deck to edit or delete it. The checkboxes for studying several decks
  together appear after "Study several together".
- The settings are one page with a row per topic; `/settings` used to be the page of
  the AI models, which is now `/settings/models`.
- Pictures on other websites show as a quiet frame in lecture notes instead of a broken
  picture.

### Upgrade notes

- An existing installation is German on every device from this version on, also in an
  English browser. To go back to English, open Einstellungen → Sprache / Language on
  that device. New installations follow the browser.

## [v0.22.0] - 2026-12-30

### Added

- API keys for other programs under Settings → Account, for example for life-hub
  and the Obsidian plugin. A key reads subjects, decks, the study status and
  lecture notes, and changes nothing. You see when each was last used and can
  revoke it at any time.

### Changed

- The browser only loads what comes from Scio itself. Pictures in lecture notes
  that lie on other websites appear as links; uploaded pictures are not affected.
- A program that sends a wrong or revoked key is refused (`401`), also while Scio
  opens without signing in. The interactive API page at `/docs` is gone;
  `/openapi.json` still describes the API.

## [v0.21.0] - 2026-12-29

### Added

- An account with user name and password under Settings → Account. It is
  optional for now: Scio also opens without signing in. Creating it needs a
  one-time code from the server.
- If your sign-in expires, Scio asks for it over the open page. Ratings and
  lecture notes wait on the device and are sent afterwards.
- `BACKUP_DIR`: the daily backups of the database can go to another folder, for
  example on another device. Without it, nothing changes.

### Changed

- Scio can no longer be shown inside other websites, and ignores
  `X-Forwarded-*` headers. `FORWARDED_ALLOW_IPS` has no use any more.

### Upgrade notes

- To create the account, follow "Account" in the README. Then sign in once on
  every device on which you study: a later version will require it.

## [v0.20.0] - 2026-12-29

### Added

- Appearance can follow the system again after you switched it: "System",
  "Light" or "Dark", per device.
- The installed version is shown in the sidebar and under "More".

### Changed

- New typeface, colours and navigation, shared with my other apps. All pages and
  functions are where they were, except:
  - On a PC, everything is in a sidebar on the left, with direct links to
    documents and statistics.
  - On a phone, the bar at the bottom has a fifth entry "More" with documents,
    statistics, settings and the appearance. The plus sign for new tests and
    decks is at the top.
- Fonts come from Scio itself. The browser no longer contacts Google, and the
  text looks the same without a connection.

### Fixed

- Opening the note editor on a page that was still open during an update no
  longer ends in an error; Scio loads the new version instead.

### Upgrade notes

- Scio now needs Chrome 123, Safari 17.5, Firefox 128 or newer.
- An installed app shows the new look from the second time you open it after the
  update. Ratings that wait on your device are kept.

## [v0.19.0] - 2026-12-29

### Added

- Scio copies the database before a new version changes it. The 3 newest of
  these copies are kept next to the daily backups.
- The Compose template runs Scio without root, with a read-only file system and
  without special rights.

### Changed

- The health check notices when the database does not respond (`503`).
  `/api/health` now answers `{"status": "ok", "version": "X.Y.Z"}`.
- Scio does not start if it cannot save to its folders, and its log says how to
  fix that. Before, it started and every save failed.
- Backups are checked more thoroughly, and one that fails halfway (for example
  on a full disk) no longer leaves an incomplete file behind.

### Fixed

- Three older database migrations ignored `DATABASE_PATH`. This never affected
  the Docker image.

### Upgrade notes

- Nothing to do: existing installations keep running as root. To run yours
  without root, follow "Running without root" in the README. Do not copy the new
  lines of the Compose template before that.

## [v0.18.0] - 2026-12-28

### Fixed

- Studying without a connection: cards you already rated no longer come back
  after a reload or when the connection returns, so you no longer rate them
  twice.
- Studying in flight mode works: you can open a deck inside the app, go on
  after each rating and leave with "Exit". Ratings are kept on your device
  even if you reload, and are sent once you are online.
- A study session no longer ends while some of its ratings still wait on your
  device. The study page says what waits and lets you send or discard it.
- If the server refuses a waiting rating for good, a message says so. Before,
  the rating disappeared without a word.
- Ending a study session no longer hangs when the server does not answer. After
  15 seconds Scio goes on.
- Practice tests: an answer you click right after opening a new test is saved
  at once. Before, a message could say that it was not saved.

### Changed

- When the server has a problem while you rate a card, studying goes on and the
  rating waits on your device. Before, the card was blocked with "Save failed".
- Updated the libraries Scio is built with to their latest minor versions.

### Upgrade notes

- After the update, open each deck once with a connection. Only then can you
  study it without one again. Ratings that still wait on your device are kept
  and sent.

## [v0.17.0] - 2026-12-27

### Fixed

- Lecture notes: the last characters are no longer lost when you close the
  editor, switch to another lecture, finish it or reload the page right after
  typing.
- You can finish a resumed study session even if the clock of your device is
  behind the server.
- A subject counts a test as taken only once it is finished.
- On phones, the buttons at the bottom of dialogs no longer touch each other,
  and messages no longer cover the bottom navigation.

### Changed

- Updated the technical basis of the user interface: React from version 18 to
  19 and Tailwind CSS from version 3 to 4. Scio looks and works as before.

### Upgrade notes

- Check your browser before you update: Scio now needs Chrome 111, Safari 16.4
  (iPhone and iPad: iOS 16.4) or Firefox 128, or a newer version. In older
  browsers, colors and layout can be broken.
- Your data stays as it is: the database, volumes and settings do not change.

## [v0.16.0] - 2026-12-27

### Security

- Updated `pypdf` (reads uploaded PDFs) from 7.1.1 to 7.3.1. A crafted PDF
  could make the old version use excessive memory
  ([GHSA-vxwm-8m4v-3m2w](https://github.com/advisories/GHSA-vxwm-8m4v-3m2w),
  high).
- Updated `DOMPurify` (HTML sanitizer used by the notes editor) from 3.4.17
  to 3.5.1
  ([GHSA-hrxw-jjj6-2g2j](https://github.com/advisories/GHSA-hrxw-jjj6-2g2j),
  [GHSA-qm7q-q8h9-jg8q](https://github.com/advisories/GHSA-qm7q-q8h9-jg8q)).
  Both only apply with the `SAFE_FOR_TEMPLATES` option.
- Updated two tools that are only used to build the app: `minimatch`
  ([GHSA-cf2h-pxjq-68xw](https://github.com/advisories/GHSA-cf2h-pxjq-68xw),
  [GHSA-c859-jr93-m5j4](https://github.com/advisories/GHSA-c859-jr93-m5j4),
  [GHSA-hqmv-qgp3-jx75](https://github.com/advisories/GHSA-hqmv-qgp3-jx75))
  and `terser`
  ([GHSA-6jpm-p5cq-9q44](https://github.com/advisories/GHSA-6jpm-p5cq-9q44)).
- Updated `postcss-selector-parser` (processes the app's styles during the
  build) from 6.1.5 to 6.1.6
  ([GHSA-67xj-gfww-g738](https://github.com/advisories/GHSA-67xj-gfww-g738)).

### Changed

- Docker images are now tagged `X.Y.Z` and `X.Y`, without a leading `v`. New
  releases no longer update `latest`; images published earlier keep their tags.

### Upgrade notes

- If your Compose file uses `ghcr.io/sg303/scio:latest` or a `vX.Y.Z` tag,
  switch to `X.Y.Z` (one fixed version) or `X.Y` (newest patch of that minor
  version) from the next release on.

## [v0.15.0] - 2026-12-01

### Added

- Practice mode: go through the cards of a deck, or of several ticked
  decks, without changing when they are due. Pick all cards, weak cards
  (still learning or forgotten at least twice) or cards due in the next 7
  days. Cards rated "Again" come back a few cards later; the summary lists
  them for editing or another round. Available from the deck page, the
  deck list and the "All caught up" screen, also when nothing is due.
- Problem cards: a card forgotten 4 or more times after you had learned it
  gets a "Needs attention" badge in the card list (with a filter) and a
  hint in the study view, so you can reword or split it. The badge goes
  away once the card is stable again (21+ day interval). Cards are never
  suspended automatically.

## [v0.14.0] - 2026-12-01

### Added

- Cards you are still learning come back in the same session: rate a card
  "Again" and it returns after a minute, between the other cards. When only
  such cards are left, they are shown a few minutes early (marked "Early")
  instead of ending the session.
- Ratings that could not be synced show a notice on the dashboard and in
  the study view, with "Sync now". After several failed tries you can try
  again or discard them.

### Changed

- The study view and the session summary count reviews instead of cards,
  because a card can now come up more than once.
- Ratings are saved exactly once, even if a save is retried, sent twice on
  a flaky connection or replayed after being offline. Offline ratings are
  scheduled from the time you gave them.

### Fixed

- A card rated "Again" while offline and then rated again online no longer
  loses the "Again".
- A resumed session with nothing left to study is closed instead of being
  offered again.
- If the browser cannot store a rating offline (storage full or blocked),
  the study view says so instead of losing it.

### Upgrade notes

- A startup migration adds the column `client_review_id` and a unique index
  to `flashcard_reviews`. Existing reviews are unchanged.

## [v0.13.0] - 2026-12-01

### Added

- Study days follow your time zone: set `TZ` (for example
  `TZ=Europe/Berlin`) in `docker-compose.yml` or `.env`. A study day runs
  from 04:00 to 04:00 local time, so studying after midnight still counts
  for the evening before. Cards due "tomorrow" become due at 04:00, and the
  daily new-card limit resets then. Without `TZ` everything runs in UTC as
  before.

### Changed

- The streak and the "reviews today" count on the dashboard now count every
  rating, also from sessions you left without finishing and from ratings
  synced after being offline.
- The success rate after a session counts Hard as a correct answer (Hard,
  Good and Easy out of all ratings).
- New cards rated Again now also count towards the daily new-card limit.

### Upgrade notes

- The Docker image now contains `tzdata`. To use local study days, add
  `TZ=<your zone>` under `environment:` in your `docker-compose.yml` (see
  the template) and rebuild. Cards already scheduled keep their due time
  until their next rating.

## [v0.12.0] - 2026-12-01

### Changed

- The rating buttons in the study view now show when you will see the card
  again for each choice (for example "6m", "1d", "15d") instead of
  "shorter/normal/longer".
- Fairer flashcard scheduling: "Hard" no longer drags a card's ease down so
  fast that it gets stuck with short intervals, "Easy" in the first learning
  step finishes learning right away, and cards you review late get credit
  for the extra days. A forgotten card is relearned with a 10-minute step
  and then comes back with a quarter of its old interval instead of
  starting over at 1 day.
- "Cards mastered" now counts every card with an interval of three weeks or
  more.

## [v0.11.0] - 2026-11-30

### Added

- Explain a flashcard while studying: after flipping a card, "Explain"
  shows a short AI explanation of why the answer is correct, based on the
  deck's documents and lecture notes. Ask follow-up questions in the chat
  below it. The explanation is saved per card, so seeing it again is
  instant and free; "Explain again" asks for a new one. The chat clears on
  the next card. Explanations use the verification model from Settings.
- "Edit card" in the study view fixes a badly worded card without leaving
  the session.

### Changed

- New Scio logo: a two-tone "S" made of two mirrored halves, like the front
  and back of a flashcard. It replaces the old gradient logo in the header,
  the browser tab icon and the installed app icon (also on iPhone/iPad).

### Upgrade notes

- A startup migration adds the columns `ai_explanation` and
  `ai_explanation_material` to `flashcards`.

## [v0.10.0] - 2026-11-29

### Added

- Study several decks together: tick decks in the deck list and choose
  "Study together". The cards of all decks are mixed in one session, each
  card shows which deck it comes from, and the session can be resumed like a
  single-deck session. Every deck keeps its own daily limit for new cards.

### Fixed

- Ratings given offline and synced later now count towards the daily limit
  for new cards.

### Upgrade notes

- A startup migration adds the column `deck_ids` to `study_sessions`.

## [v0.9.0] - 2026-11-17

### Added

- Deck setting "Order of new cards": oldest first (as before) or random.
  Random shuffles the unseen cards once per day, so the order stays stable
  across reloads and resumed sessions.

### Upgrade notes

- A startup migration adds the column `new_card_order` to `flashcard_decks`.
  Existing decks keep the previous order (oldest first).

## [v0.8.0] - 2026-11-15

### Added

- Generate with your ChatGPT subscription: connect it under Settings → AI
  providers with OpenAI's official "Sign in with ChatGPT". After the first
  sign-in, the plan's top three GPT models are added as subscription models.

### Security

- Update react-router to 7.18 to fix GHSA-337j-9hxr-rhxg and
  GHSA-wrjc-x8rr-h8h6 (Scio was not exploitable: no server rendering and no
  user-controlled link targets).

## [v0.7.4] - 2026-11-12

### Changed

- Remove 25 redundant or low-value test cases while retaining checks for
  learning correctness, paid generation, data preservation and security.

### Fixed

- Studying a deck again shortly after finishing a session no longer offers to
  continue the finished session with its old cards, where every rating failed
  with "Save failed".
- Isolate SQLite connection tests from the configured app database and make
  rejected-origin tests safe even if the origin guard regresses.
- Strengthen answer-key truncation, repaired explanation, minimum review
  interval and backup failure checks; correct misleading test descriptions.

## [v0.7.3] - 2026-11-10

### Changed

- Raise the document upload limit from 100 MB to 300 MB so large textbooks
  can be uploaded.

## [v0.7.2] - 2026-11-08

### Security

- Update backend dependencies with known vulnerabilities: python-multipart
  0.0.33, FastAPI 0.162 (Starlette 1.x), Uvicorn 0.54 and Pydantic 2.14.
- Replace the deprecated, vulnerable PyPDF2 with its maintained successor
  pypdf for PDF parsing and chapter splitting.
- Update the frontend toolchain to Vite 8, Vitest 5, @vitejs/plugin-react 6
  and vite-plugin-pwa 2, and React Router to 6.30.6. This resolves all
  critical and high npm audit findings.
- Update pytest to 9.2 (fixes GHSA-6w46-j5rx-g56g) together with
  pytest-asyncio 1.4, and update SQLAlchemy 2.1, aiosqlite, httpx and
  python-docx. SQLAlchemy is now installed with its `asyncio` extra because
  2.1 no longer pulls in `greenlet` on its own.
- Force patched versions of the build-time dependencies minimatch 11
  (GHSA-g3hv-75wg-m249), KaTeX 0.19 (GHSA-238p-pmpm-9mq7) and, for the PWA
  service worker build, glob 14 through npm overrides.

### Changed

- Build the frontend with Node 24 LTS (Node 20 reached end of life) and
  update the GitHub Actions used by CI and releases to their current major
  versions.
- Let Dependabot propose weekly updates for npm, pip, Docker and GitHub
  Actions dependencies.
- Update aiofiles to 25.1 and python-dateutil to 4.0.

## [v0.7.1] - 2026-11-04

### Fixed

- Behind a TLS-terminating reverse proxy (Traefik, nginx, Caddy), API writes
  such as creating a subject failed with "Cross-origin writes are not allowed".
  The Docker image now trusts the proxy's `X-Forwarded-Proto` header by default
  (`FORWARDED_ALLOW_IPS`), so the public `https` origin matches.

## [v0.7.0] - 2026-11-04

### Fixed

- Keep active flashcard queues stable across tab focus and reconnection, and
  reset daily new-card counters when a session crosses midnight UTC.
- Reject invalid answer keys before padding options; preserve single-letter
  choices and answer mappings when recovering malformed AI responses.
- Keep paid partial question results if later generation strategies fail.
- Preserve newer lecture edits when an earlier AI formatting request finishes.
- Clear external flashcard source references when deleting a subject's tests.
- Support Unicode deck titles in CSV and Anki download headers.
- Respect database and upload paths configured through environment or `.env`
  outside Docker.

### Security

- Reject API writes from untrusted browser origins, including form submissions.
  Same-origin LAN/Tailscale access, explicit allowed origins, and CLI requests
  remain supported. The Vite proxy preserves the browser-facing Host header.

### Added

- A consistent release process with synchronized app versions, release tag
  validation, versioned Docker images, and GitHub Releases. Maintainer and
  AI agent instructions are documented in `RELEASING.md`.
- Large books can be split into one document per main chapter, right after
  upload or later from the document's menu, so tests and decks can use just
  the chapters you need. Chapters are found for free from PDF bookmarks or
  Word/Markdown headings; for PDFs without bookmarks an AI model of your
  choice finds them from the table of contents, without reading the whole
  book. You review and adjust the chapters before they are created. The book
  is kept, and its chapters are grouped under it in every document list.

### Upgrade notes

The new chapter columns on documents are added automatically on startup.

### Manual verification

Study several cards, switch to another tab for over five minutes, then return:
the next card should remain correct. Export a deck named “数学 Łódź” as CSV
and Anki. Upload a Markdown book with several top-level headings and use
“Split into chapters” to review and create its chapter documents without AI.

## [v0.6.0] - 2026-11-03

### Added

- A default AI model under Settings → AI models; subjects can override it
  with their own model. “Finish lecture” uses the resolved model directly
  without asking again each time.
- New flashcards can be added to an existing deck in the wizard, including
  cards based on lecture notes. Generation takes existing cards into account;
  new sources remain stored in the deck for future additions.
- Language selection for generated questions, answers, and cards in subjects
  and wizards. “Auto” follows the language of the study material; the selected
  language is saved for future generations.

### Fixed

- Space and Enter flip every flashcard without requiring a click first;
  keys 1–4 continue to rate the answer.
- The Study counter no longer subtracts cards started today twice and shows
  the actual remaining daily allowance.

### Upgrade notes

The new language columns are added automatically on startup.

## [v0.5.0] - 2026-11-03

### Added

- Lecture notes in Subjects: a “Lectures” section with “New lecture”.
  The editor formats Markdown as you type (headings, lists, tables, `/` menu).
  Images can be pasted (Ctrl+V) or dragged and dropped. Notes save automatically,
  remain in the browser during a connection failure, and sync afterward;
  Ctrl+S saves immediately.
- The editor can be minimized to a bar and stays open while navigating Scio.
- “Finish lecture”: AI corrects spelling and structures notes without adding
  or removing content. A comparison view shows every change (“Keep formatted” /
  “Restore original”); the original text remains saved. If AI changes images,
  the result is discarded.
- Flashcards and tests from lectures: lectures appear as selectable sources
  in the wizards, and lecture menus offer “Create flashcards” and “Create test”.
  Later additions (Add cards/questions) reuse the notes.

### Changed

- Selected exam objectives documents now appear in a separate prompt section:
  AI treats them as exam learning objectives, aligns questions and cards with
  them, and does not ask questions about the list itself.

### Upgrade notes

New tables and columns are created automatically on startup.
Images from notes are stored in the `./uploads` volume and are not included
in the automatic database backup.

## [v0.4.0] - 2026-11-03

### Added

- A new “AI providers” tab under Settings to save, replace, and remove the
  OpenRouter API key. The key is validated with OpenRouter before saving and
  takes precedence over the `OPENROUTER_API_KEY` environment variable.
- Claude subscriptions as a second AI provider: install the official
  Claude Code CLI with a click (volume `./claude:/app/claude`) and sign in
  through Anthropic's website. Opus, Sonnet, and Haiku “(subscription)” then
  become available; cost estimates show “Included in your Claude plan”.
- Subscription usage display (five-hour window and weekly usage), with reset
  times and a “Check now” button.

### Fixed

- Test generation no longer stays on “Generating” indefinitely when accessed
  through `http://<IP>` (LAN or Tailscale): `crypto.randomUUID()` is only
  available in secure contexts (HTTPS, localhost).

### Upgrade notes

Add the new `./claude:/app/claude` volume to your `docker-compose.yml`
(see `docker-compose.yml.template`); otherwise, the CLI and sign-in are lost
whenever the container is rebuilt.

## [v0.3.0] - 2026-10-21

### Added

- Subject selection directly in test and deck wizards. The subject's default
  documents are preselected; all others remain selectable. Documents can be
  uploaded in the wizard and are selected automatically afterward.
- “Assign subject” and subject labels in the Tests and Flashcards lists;
  “Your subjects” and “View statistics” on the Dashboard.
- Templates in the test wizard (“Start from template”) and an option to save
  generation settings as a template.

### Changed

- Navigation reduced to four sections (Dashboard, Subjects, Flashcards,
  Tests), with a “New” menu and a settings gear. Documents is a tab under
  Subjects; templates are under Settings.
- When a subject is selected, questions/cards already belonging to it are
  not generated again.
- Templates no longer generate tests directly. Deleting a template asks for
  confirmation and lists affected legacy tests.

### Fixed

- Deleting a test from the subject page always failed.

## [v0.2.1] - 2026-10-21

### Fixed

- Test generation failed in every strategy with “object NoneType can't be
  used in 'await' expression”: the router's progress callback was synchronous,
  but the generator awaited its return value. The callback is now asynchronous,
  with a regression test file covering this behavior.

## [v0.2.0] - 2026-10-21

### Added

- Comprehensive UI redesign (PRs #22–#24): a new minimalist design system
  with complete shadcn tokens for light and dark themes
  (`frontend/src/index.css`, neutral grays, indigo as the only accent).
  The theme follows the system setting by default; the header's Sun/Moon
  toggle saves the choice in localStorage under `scio-theme`, with an inline
  script preventing startup flicker.
- Shared UI components (`PageHeader`, `SectionHeader`,
  `List`/`ListRow`/`ListIcon`/`RowActions`, `TestRow`, `EmptyState`,
  `StepIndicator`, `CostEstimate`, `GenerationStatus`, `OptionCard`)
  standardize lists and page layouts across core pages. Header and navigation
  are consolidated in `components/layout/AppLayout.tsx`.
- Automatic database backups: a consistent database copy is saved to
  `data/backups/` shortly after startup and daily thereafter; the 14 most
  recent copies are retained. A new API endpoint supports immediate backups
  (a UI card will follow in the planned redesign).
- Regression tests for assigning flashcard reviews to concurrent study sessions.
- Frontend unit tests for starting offline study.
- An `npm test` command using Vitest for frontend unit tests.
- Actual cancellation of the pending generation request in the browser
  using `AbortController`.

### Changed

- Geist/Geist Mono font stack replaces Outfit/JetBrains Mono; corner radius
  is 0.5rem. Decorative gradients, glassmorphism and glow effects,
  `.stagger-*` utilities, and fade-in animations have been removed.
- Study cards use theme tokens (“Question”/“Answer” labels, ratings mapped
  to destructive/warning/primary/success). Card status and rating colors
  are centralized in `lib/studyColors.ts`; score color helpers
  (`getScoreColor`/`getScoreBgColor`) are in `lib/utils.ts`.
- Subject and flashcard pages use the shared page layout. All nine core pages
  fit a 390 px viewport; subject score thresholds are standardized at 80/60
  (previously 70/50).
- Test and template generation status responds immediately to cancellation
  requests.
- The offline queue explicitly checks whether a locally saved study queue
  is available when starting a deck.
- Review records now store their study session so session statistics can be
  aggregated accurately.
- Generation request count fields (`num_cards`, `num_questions`, `num_choices`)
  have server-side bounds (1–100 cards or questions, 2–10 answer choices);
  invalid values are rejected with 422.
- Quiz generation fallback strategies request only the missing number of
  questions; previously generated, paid-for questions are reused rather
  than discarded.
- Deck and subject overview pages calculate statistics in aggregate rather
  than per item, noticeably improving list performance with larger datasets.
- The database uses WAL mode with a five-second busy timeout: reads (for
  example, during long AI generation) no longer block other operations' writes.
- FastAPI validation errors display readable frontend messages (field and
  cause) rather than “[object Object]”.

### Fixed

- Review bars on the Stats page previously had zero height.
- Template score sparklines now load historical data
  (`placeholderData` instead of `initialData`).
- Flashcard cost estimates use token prices per million tokens without
  dividing the price by 1,000,000 twice.
- The deck detail page no longer overflows at 390 px width.
- Offline study can start after a reload or a fresh launch without a network
  connection using a previously saved queue.
- Cancelling completed or failed test generation no longer falsely reports
  success. The API returns a conflict with the actual final state instead.
- Cancellation requested immediately before persistence prevents the
  generated test from being saved.
- Overlapping study sessions for the same deck no longer mix review and
  rating statistics.
- The SM-2 ease factor penalty is no longer applied twice, and study sessions
  receive the correct study date on every review.
- Dates, times, and the “see again in …” hint after rating are no longer
  shifted by the browser's timezone offset outside UTC. API timestamps
  without a timezone are interpreted as UTC.
- Study rating buttons are accessible again on phones in landscape mode
  (scrollable card area and bounded card height).
- Answers and rating buttons are inaccessible to keyboard navigation and
  screen readers until the card is flipped.
- The “Study” button on a deck with no due cards is actually disabled and
  no longer opens a study session.
- The installed PWA starts with a light splash screen instead of an almost
  black one.
- Generating more than 30 flashcards no longer fails with a server error,
  and cards with JSON `null` for front/back no longer invalidate the entire batch.
- Unknown `/api/` paths return an actual HTTP 404 instead of HTTP 200 with
  a “Not Found” body.
- The offline queue no longer sends ratings twice, loses entries added during
  an ongoing synchronization, or silently discards offline ratings when their
  study session has already been completed.
- Offline synchronization runs throughout the app, rather than only during
  an open study session; deck, Dashboard, and streak counts update afterward.
- Completing a study session offline displays the summary instead of an
  error page.
- Failed frontend actions (deleting, saving, flashcard creation, AI verification)
  show visible errors instead of failing silently. Deleting a document
  requires confirmation.
- Test and deck lists update immediately after create-and-generate operations.
- Resuming an interrupted study session no longer creates phantom or duplicate
  sessions, and the study view no longer freezes during rapid ratings or
  completion (P2.1/P2.2).
- Failed AI calls during subject generation no longer leave empty test or
  card objects, and other actions are no longer blocked by a database lock
  during generation (previously up to two minutes).
- Generation returns a clear 404 when referenced documents are missing
  (for example, after deletion), rather than silently generating without
  the study material.
- Deletion consistently cleans up related data: deleting a test or template
  leaves no orphaned tests, questions, or card references; deleting a deck
  leaves no review rows; document references are removed from test, deck,
  and subject configurations.
- Cancelling quiz question generation stops generation completely; no further
  AI requests are sent in the background.
