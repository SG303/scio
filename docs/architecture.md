# Architecture decisions

Why Scio works the way it does. Read the matching section before you change
one of these areas; the short rules that must never break are in
[AGENTS.md](../AGENTS.md) under "Hard rules". Add new decisions here, not in
AGENTS.md.

- **Generation progress (P6.2): polling instead of SSE.** Progress of long AI
  generations uses simple polling (`GET /api/generation/progress/{token}`,
  1.5 s interval) instead of server-sent events. Reason: no WebSocket/SSE
  needed in FastAPI, no proxy configuration for Tailscale, code stays simple.
  Cancel is cooperative: the frontend sets a flag, the generator checks it
  between batches and raises `GenerationCancelled`. An OpenRouter call that is
  already running finishes and its result is discarded. Whoever moves to
  SSE/streams: `generation_progress.py` and `hooks/useGenerationProgress.ts`
  are the only touch points.
- **Scheduling (`services/spaced_repetition.py`): SM-2 with Anki-style
  steps.** New cards go through learning steps of 1 and 10 minutes (Hard on
  the first step waits 6 minutes, Easy graduates at once with 4 days, Good
  after the last step with 1 day). Review cards use day intervals: Hard
  ×1.2 and EF −0.15, Good ×EF (EF unchanged), Easy ×EF×1.3 and EF +0.15;
  at an interval of 1 day Hard gives 2 and Good 6 days. Intervals are
  forced to rise strictly Again < Hard < Good < Easy (Good grows at least
  by one day, so a card at EF 1.3 never gets stuck at 1 day). Day
  intervals are due at the start (04:00 local) of the target study day, not
  at the time of day of the rating; minute steps stay exactly now + N
  minutes. Reviews that come late count part of the overdue study days
  (Hard ¼, Good ½, Easy all) when `last_reviewed_at` is known. Again on a review card is a lapse: EF −0.20,
  state `relearning` with one 10-minute step (Hard 15 minutes), and
  `interval_days` keeps a quarter of the old interval (at least 1 day) as
  the interval for returning to review, so no extra column is needed. While
  a card relearns, `interval_days` is that target, not its wait: the UI
  shows minutes from `next_review_at` for learning/relearning and days from
  `interval_days` only for review. Again while relearning stays in
  relearning without a second EF penalty.
  This replaces the earlier textbook formula, where Hard counted as SM-2
  `q=2` and cost EF 0.32 per press, and Again during relearning fell back
  to `learning`. That formula sank cards rated Hard a few times to EF 1.3
  for good ("ease hell") although Hard is a successful answer. The softer
  −0.15 still lets genuinely hard cards drift down. Old data needs no
  migration: relearning cards from before have `interval_days = 0` and
  return to review with 1 day; out-of-range learning steps are clamped.
- **Study days (`services/study_day.py`): 04:00 to 04:00 local time.** One
  helper decides "today" for scheduling, the overdue bonus, the daily
  new-card limit, resumable sessions, the daily shuffle of new cards, the
  streak and the reviews-per-day chart. A rating at 01:30 belongs to the
  evening before, like in Anki. The zone comes from `TZ` (IANA name, via
  the environment or `backend/.env`); empty or unknown names log a warning
  and fall back to UTC, never a crash. A host whose system clock is local
  but has no `TZ` variable still runs study days in UTC. A rating just
  before 04:00 with a 1-day interval is due again at 04:00, minutes later
  (same as Anki). Existing `next_review_at` values are not migrated; they
  simply keep their old time of day until the next rating.
  SQLite stores naive UTC text: every datetime is written or bound through
  `to_utc()` and read through `as_utc()`. Streak and chart count the review
  log in SQL per UTC hour (`strftime('%Y-%m-%d %H', reviewed_at)`) and fold
  the hours into study days in Python. This is exact for zones with
  whole-hour offsets (Europe, Americas); in a zone like India (+05:30) a
  rating within half an hour of 04:00 can land on the neighbouring day.
  The streak counts every rating in the review log (also ratings outside a
  session, of unfinished sessions and offline replays), no longer only
  completed sessions.
  The router takes `now` once per request and passes it to
  `calculate_next_review` and `preview_intervals`, so the button previews
  (`interval_previews`, rating 1–4) show exactly what the rating stores.
  Queue previews carry `interval_minutes` because the queue is loaded once
  and `next_review_at` would look shorter for cards shown later. A card
  counts as mastered at an interval of 21+ days, regardless of EF.
- **Offline study (P6.4): one rating log, one function.** Two things are kept
  in `localStorage`, both exactly as they are:
  - the study list of each deck or mix as the server sent it
    (`scio:study:list:<key>`). If the browser refuses, the list lives until
    the page is closed and the session says it cannot continue offline;
  - the log of ratings given on this device (`scio:offline:reviews`). Every
    rating is written **before** it is sent and marked as confirmed, with the
    server's answer, once the server has it.

  Which cards are open is decided only by `openCards(list, log, now)`
  (`lib/openCards.ts`), asked again after every rating, sync or discard. No
  filtered copy is stored and no other place may filter cards: earlier
  versions did, and rated cards came back. To know whether a list was made
  with or without a rating, list requests and confirmations share a counter
  (`nextSeq`): a rating confirmed before the list was *requested* is part of
  it, any other one is replayed on top. Learning steps after a replayed
  rating come from `requeueAfterRating` (the server's answer or, offline, the
  card's preview); SM-2 is not repeated in the browser. A confirmed entry is
  deleted a day after its confirmation, once every stored list with its card
  was requested later.

  There is one way to the server (`flushOfflineReviews`): oldest first, one
  at a time (on mount, on the `online` event, app-wide in `App.tsx` and with
  every rating), so a rating never overtakes an older one. Studying waits at
  most 3 s for it, and a request without an answer is given up after 15 s
  like one that did not reach the server. Every rating carries a random `client_review_id`
  (`lib/randomId.ts`, via `crypto.getRandomValues`; never
  `crypto.randomUUID()`, which only exists on HTTPS/localhost) and, unless it
  is sent right away, its `reviewed_at`. The id belongs to one showing of a
  card, not to one tap: if an attempt seemed to fail but reached the server,
  another rating for the same showing is answered with the first one, and the
  page counts that. Errors: network errors stop the run;
  5xx/429 stop it too and count an attempt, after 5 attempts the automatic
  sync waits and `PendingReviewsNotice` (study page, dashboard) offers "Try
  again" or, after a confirmation, "Discard". In both cases the rating waits
  and studying goes on. A 400 for a completed session is resent without the
  session; other 4xx (404 deleted card, 409, 422) are permanent and dropped,
  with the "Save failed" banner if the card is on screen, else (studying went
  on, or the page was left) with a toast.
  The banner also
  appears if a rating is neither on the server nor stored. A card that comes
  back after a rating without an answer has no previews (buttons show "—").

  Only `endSession` on the study page completes a session, and never while a
  rating of the session or of a card in its list waits: the page then shows
  "Ratings still to be saved", and Exit just leaves (the session can be
  resumed that day). Completing has the same 15 s limit as a rating
  (`lib/timeLimit.ts`); after it the page goes on as without a connection,
  whether the server completed the session or not. A session started without the server has no id, so its
  ratings count for the schedule and the streak but not for a session.
  How to study (session, resumed session or without the server) is decided
  once per visit; the check for an open session is not repeated afterwards,
  or coming back to the tab would interrupt studying.
  Study requests use `networkMode: 'always'`: TanStack Query would otherwise
  pause them in flight mode, with the rating only in memory.

  Other tabs share the storage: every change starts from what is stored at
  that moment. Copies of lists from 0.17.0 and older
  (`scio:offline:queue:*`) are removed unread, because they may offer cards
  that were rated; ratings that waited then have the same key and format and
  are sent.
- **Idempotent ratings:** `flashcard_reviews.client_review_id` (unique index
  `ix_flashcard_reviews_client_review_id`, migration
  `add_review_idempotency.py`; NULL for old rows). `submit_review` checks
  the id before the session checks, so a replay after the session was
  completed is still recognised; a repeat returns the card's current state
  with `duplicate: true` and changes nothing; the same id for another card
  is a 409. Two concurrent requests with one id both pass the check: the
  unique index rejects the second insert, which is rolled back and answered
  as a duplicate. `reviewed_at` is clamped to [previous rating or now − 30
  days, now] and never rejected, so a wrong device clock cannot lose a
  replay; the rating is scheduled from that time (previews from the real
  time).
- **In-session learning loop (`lib/sessionQueue.ts`):** the server queue
  is due learning/relearning cards first, then due review cards, then new
  cards (no interleaving). It no longer filters out cards rated earlier in
  the session (`cards_studied_json` only feeds the resume prompt and ghost
  detection): such cards are either not due or due again on purpose. In
  the browser, a card still in a learning or relearning step after a rating
  waits until its `next_review_at` and then comes before the queue; when
  the queue is empty, waiting cards are shown ahead of time with an "Early"
  hint (Anki's learn ahead, no countdown). The session ends when nothing is
  left. The card's React key is `id-attempt`, so a card shown twice in a row
  starts hidden. Progress and the summary count reviews, not cards. A
  session with nothing to study is completed right away, so it is not
  offered for resuming again.
- **Practice mode and problem cards (`services/practice.py`):** a practice
  round (`/flashcards/practice?decks=1,2&filter=weak`, page
  `PracticeSession.tsx`) works for one or more decks and is **read-only**:
  `GET /api/flashcards/practice` and `.../practice/counts` write no card,
  review or session, ratings stay in the browser (`lib/practice.ts`), and
  there is no offline cache. Filters: all cards (new ones included), weak
  (learning/relearning, or at least 2 lapses; new cards never) and due soon
  (seen before and due by the start of the study day `days` ahead, default
  7, overdue included). The order is shuffled in the browser. Again puts
  the card back after 3 other cards (or last); Hard, Good and Easy finish
  it, because Hard counts as known (as in the success rate). Known side
  effect: practising a card shortly before it is due makes the real review
  easier, so that rating can give a slightly longer interval than earned.
  A lapse is a rating Again with `state_before = 'review'` (Again while
  relearning is not counted again), counted per card from
  `flashcard_reviews` with one `GROUP BY`, so there is no lapse column.
  A card with 4+ lapses is a problem card (`needs_attention` in the card
  list and the study queue) until it is back at a 21+ day review interval:
  cards store no edit time, so editing cannot reset the count. Problem
  cards are only flagged, never suspended or skipped. Practice ratings are
  not in the review log, so they never count as lapses.
- **Mixed study sessions:** one session can cover several decks
  (`StudySession.deck_ids`, `deck_id` stays NULL; route
  `/flashcards/study?decks=1,2`). Decks are never merged: cards keep their
  deck, so stats, subjects and generation dedupe stay per deck. Each deck's
  daily new-card limit still applies; it is counted from the review log
  (`new_cards_introduced_today`: new cards rated for the first time this
  study day, Again included, because the card is no longer new after any
  rating), so
  single-deck sessions, mixed sessions and offline replays share one limit
  per deck. The per-session counter `new_cards_reviewed_today` is still
  written but no longer read. Resume matches only a session with exactly the
  same deck set. The stored study list has the key `mixed:<sorted ids>`. "Study" on
  the start page and in a subject is such a session over every deck with something
  due (`studyTargetOf`, at most 50). Without a connection it works only if exactly
  this mix was loaded before, otherwise it leads to the deck list.
- **PWA (P6.4):** manifest and service worker via `vite-plugin-pwa`
  (autoUpdate). `/api/**` is never in the service worker cache
  (`navigateFallbackDenylist`): the API needs the server, offline API calls
  fail into the react-query error paths in a controlled way.
- **SQLite pragmas (round 4):** WAL + `busy_timeout=5000 ms` are set per
  connection via the `connect` event in `database.py`, so the open READ
  transaction during the AI call no longer blocks writes. In-memory test
  engines create their own engines and do not use the app engine event.
- **Startup (`services/startup.py`):** before the first change to the data,
  Scio checks that it can write its folders and copies the database if this
  version starts on it for the first time.
  - *Folders:* without write access everything looks healthy, because reading
    works, but every save fails. So Scio stops and the message names the
    command. Only paths Scio writes to itself count (a mounted disk has a
    `lost+found`), it tests the rights and writes no test file (a full disk is
    not a missing right), and the folder of the Claude CLI only gets a warning.
  - *Copy:* the settings table holds the version that last finished its
    migrations (`app_version`). `update_copy_for` marks a copy whose start has
    not finished: Docker restarts a failing container again and again, and the
    copy from before the first try must neither be repeated nor pushed out. The
    copies have their own name and limit (3), so daily backups never remove
    them. They always stay next to the database, also with `BACKUP_DIR`: an
    update must not depend on another device. For the same reason nothing
    touches `BACKUP_DIR` at startup, where an unreachable network drive could
    block for minutes.
  - *A failed copy* (disk full, damaged file) stops the start only if this
    version adds tables or columns, found by comparing the ORM with the
    database. Otherwise Scio warns and starts: updates may be installed
    automatically, and there is nothing to go back from. A migration that
    changes data without changing the structure must tell `_schema_changes`.
  - The health check answers 503 without a working database. Its start period
    (120 s) leaves time for the copy; until it is done the app does not answer.
- **Container user:** the image runs as `scio` (1000) since 0.24.0. An
  installation whose folders still belong to root does not start then, and its
  log names the command (see "Folders" above). Nothing changes the owner by
  itself: that would need root again.
- **Look and navigation:** `src/tokens.css` is a copy of the tokens all SG303
  apps share; do not change values there, override them in `src/index.css`. It is
  imported into the base layer, otherwise its element rules would win over every
  utility class. `index.css` maps the names of shadcn/ui to the tokens: its
  `accent` is the hover surface and its `primary` the near-black main button, so
  the colour of Scio is `brand`. Colours use `light-dark()`; `data-theme` on
  `<html>` pins a theme, no attribute follows the system. From 900 px (`nav:`)
  everything is in the sidebar; below, the tab bar has four areas and "More"
  (`/more`). `index.css` also makes controls 44 px high on phones and turns
  dialogs into sheets from the bottom, because `components/ui/` is not edited.
  Any text may break inside a word (`overflow-wrap: anywhere` on `body`), since
  names can be one long word; fixed words of controls opt out.
- **Calm pages:** scio follows "Calm" in the app standard: one column, at most one
  large number, no frames and no line per row. A row already gives its short answer
  (`LinkRow`); rows of the settings that open in place have their own address
  (`OpenRow`, `/settings/<name>`). Rare actions are in the opened entry, not in every
  row. Studying, practising and taking a test hide the navigation.
- **Languages (`src/lib/i18n/`):** `t` holds the texts of the current language and
  is a live binding, so helpers outside of components can use it, too. In exchange,
  changing the language renders the whole page again (`main.tsx`), so no text may be
  kept in a state, a memo or a `React.memo` component. The page is never built anew:
  that lost the last words of an open note and everything typed into a form. Only
  the menus inside the note editor stay in the old language until a note is opened
  again. The choice is in `localStorage`. Without one the server decides (`default_language` in
  `/api/auth/session`): `startup.remember_language` stores `de` once for
  installations from before 0.23.0 and nothing for new ones, where the browser
  decides. Only the very first visit of a device waits for that answer (at most
  1.5 s); a later answer counts from the next start on. Server errors carry `code` and `params`; English shows the message of the
  server, German the text for the code, and an unknown code keeps the original (e.g.
  what an AI provider answered). The language of generated cards is a separate
  setting and is stored in English, because it goes into the prompt.
- **After an update** the service worker removes the files of the old version. A
  page that is still open goes on, but parts it has not loaded yet (the note
  editor) are gone: `vite:preloadError` in `main.tsx` then loads the page again.
- **Menu and subjects (round 5):** four main areas (start page, Subjects,
  Flashcards, Tests), a "New" menu on the start page and the settings. Documents are
  global; a subject only remembers default documents (preselection, never
  exclusive). Tests and decks are optionally assigned to a subject
  (`subject_id`) in the normal wizards, later via "Assign subject". With
  `subject_id`, `create-and-generate` deduplicates against the subject's
  existing questions/cards (`subject_materials.py`).
- **Claude subscription (round 6): official CLI instead of tokens.**
  Subscription models have the model ID `claude-subscription/<alias>`
  (opus/sonnet/haiku); `openrouter_client.chat_completion_json` recognises the
  prefix and calls `claude_cli.chat_completion` (`claude -p`, **all tools
  off** via `--tools ""`, prompt over stdin, empty temporary working
  directory, `ANTHROPIC_*` removed from the env). No "provider" DB field, no
  migration. Scio **never** reads, stores or forwards Claude tokens: the web
  login starts `claude auth login`, shows the Anthropic URL and only passes the
  one-time code to the CLI; the CLI manages the tokens itself. Reason:
  Anthropic's terms forbid apps from collecting or brokering Claude
  credentials (tools such as OpenCode/Cline/CLIProxyAPI that used tokens
  themselves were blocked in 2026). The CLI is **not** in the Docker image
  (public repo/image = no redistribution of proprietary software); it is
  installed with one click via the official installer into `CLAUDE_CLI_HOME`
  (`/app/claude`, volume) and updates itself there. Never enable tools for
  `claude -p` without assessing the prompt injection risk from uploaded
  documents.
- **ChatGPT subscription: Sign in with ChatGPT instead of a CLI.** Unlike
  Anthropic, OpenAI officially lets open-source and locally hosted apps use a
  ChatGPT plan (developers.openai.com/siwc), so Scio holds the OAuth tokens
  itself (`services/chatgpt_plan.py`, model IDs `chatgpt-subscription/<slug>`,
  routed in `openrouter_client`). The app registers dynamically on the first
  sign-in (issued client ID in `chatgpt-client.json`). OpenAI only redirects
  to `127.0.0.1` on the browser's computer, so the owner pastes the
  unreachable callback address into Scio. Tokens live in
  `chatgpt-credentials.json` next to the DB (0600, atomic writes), **never in
  the DB** (backups) and never in logs or API responses. Generation uses
  `POST /v1/responses` with `store:false`, `stream:true`, the system prompt as
  a developer message and `json_object` format (retry without it, like
  OpenRouter); no tools, so no prompt-injection execution risk. The plan's
  top three models are seeded once after the first sign-in. OpenAI shares no
  usage numbers; a limit shows as an error pointing to ChatGPT → Usage. This
  does **not** relax the Claude rule above: Claude tokens stay with the CLI.
- **OpenRouter key in the web UI:** the key lives in the settings table
  (`openrouter_api_key`) and takes precedence over `OPENROUTER_API_KEY`; the
  API only returns the last 4 characters. Before saving, `GET /key` checks the
  key with OpenRouter (free).
- **Templates are pure templates:** the wizard only *copies* a template
  (`?template=`), it never links it. `create-and-generate` always writes
  `is_template=False`, `POST /tests/generate/{id}` rejects template IDs and
  templates never get a `subject_id`. Reason: the `TestConfig.tests` cascade
  would delete every test attached to a template when the template is
  deleted. Old tests still attached to a template are shown in the delete
  confirmation via `test_count`.
- **Exam objectives steer the focus:** documents of type `exam_objectives` are
  not study material but the exam's learning objectives. When selected, the
  generators put them into their own prompt section "EXAM OBJECTIVES" with
  the instruction to align questions/cards with them
  (`services/exam_objectives.py`). They stay freely deselectable in the wizard
  (the owner's wish); do not force them automatically.
- **Lecture notes (lectures):** table `lectures` (belongs to one subject,
  Markdown in `content`), router `routers/lectures.py`. Images live under
  `<uploads>/lectures/<id>/<uuid>.<ext>` (only PNG/JPEG/GIF/WebP, **no SVG**
  because of scripts); the Markdown links
  `/api/lectures/{id}/images/{name}`. Deleting a lecture deletes its image
  folder; a subject with lectures cannot be deleted (409), notes are never
  deleted implicitly. Editor: Milkdown Crepe, lazy loaded
  (`components/lectures/MarkdownEditor.tsx`, colours bound to the tokens via
  `markdown-editor.css`). The dock (`LectureDock` in `App.tsx`, state via
  `LectureEditorProvider` in `main.tsx`) survives navigation; minimised, the
  editor stays mounted. Autosave 1.2 s after the last change; every change is
  also written to `localStorage` (`scio-lecture-draft:<id>`) and wins on the
  next open until the server confirms it. Milkdown reports changes 200 ms
  late, so everything that needs the current text (save, close, switch,
  Ctrl+S, finish, compare, `pagehide`) first calls the listener's `flush()`
  through `flushRef`; closing repeats the save until nothing new was typed.
  Caution: `db_backup.py` only backs
  up the DB, not the images in the uploads volume.
- **Finishing a lecture (AI formatting):** `POST /api/lectures/{id}/format`
  (`services/lecture_formatter.py`) fixes spelling and structures the
  Markdown **without adding or removing content**. The result is saved
  immediately, the previous text goes into `original_content` (comparison
  view with word diff in the dock, "Restore original" via PATCH). One call per
  click; the result is never lost. The server discards the result if the set
  of image URLs changes; this check must not be removed. Before the call the
  frontend saves the notes; the editor is locked during formatting. Columns
  `original_content`/`formatted_at` via the idempotent migration
  `add_lecture_formatting.py`.
- **Lectures as study material:** tests and decks store their source lectures
  in `lecture_ids` (JSON, like `document_ids`; migration
  `add_lecture_sources.py`). `services/lecture_sources.py` turns them into
  document-like objects (`doc_type="lecture_notes"`, image links removed) for
  the generators; all follow-up generations (regenerate deck, add
  questions/cards, new test from config) use the stored `lecture_ids`. A
  missing lecture = 404 before the AI call; when a lecture is deleted, its ID
  is removed from all `lecture_ids`. Templates never get `lecture_ids`
  (lectures belong to a subject). In the wizard, lectures only appear with a
  selected subject; `?lecture=<id>` (together with `?subject=`) preselects
  one.
- **Splitting books into chapters:** on request, a document (usually a large
  PDF) is split into one document per main chapter
  (`services/document_chapters.py`, `POST /api/documents/{id}/chapters/detect`
  → preview, `POST /api/documents/{id}/chapters` → create). Cheap detection
  first: PDF bookmarks, DOCX "Heading 1" or Markdown `#`; the AI only for
  PDFs without bookmarks and only on click. The AI **never sees the whole
  book**, only the first pages (table of contents) and the start of each
  page, and only returns start pages; the server always cuts the text
  (`locate_chapters` corrects printed vs. PDF page numbers). Nothing is saved
  before the owner confirms the preview. Chapters are normal documents with
  `parent_document_id` (+ `page_start`/`page_end` for PDFs; migration
  `add_document_chapters.py`) and inherit the `doc_type`; the book is kept. A
  book is split only once (409), chapters are not split further. Deleting a
  book deletes its chapters (references are cleaned up). The UI groups
  chapters under the book (`lib/documents.ts`, `DocumentPicker`, Documents
  page).
- **Card explanations in the study view:** `POST
  /api/flashcards/cards/{id}/explanation` (`services/card_explainer.py`)
  explains a card with the **verification model** (no separate setting). The
  deck's **full** material (documents + lecture notes) goes into the prompt,
  also for every follow-up (`.../explanation/ask`): the owner chose accuracy
  over cost, so there is deliberately no passage search. If the deck has no
  material, or the material would take more than 60 % of the model's context
  window (chars / 4 vs. `context_length` from OpenRouter, the ChatGPT plan
  or the Claude subscription; 128k fallback), the AI explains without it and
  the UI says so (`material`: `used` / `none` / `too_large`). The first
  explanation is stored on the card (`ai_explanation`,
  `ai_explanation_material`; migration `add_flashcard_explanation.py`) and
  returned without an AI call; `regenerate` replaces it, and changing front
  or back via `PUT /cards/{id}` deletes it. The follow-up chat is never
  stored: the frontend sends the history with each question, and the panel
  (`ExplanationPanel`) is mounted per card, so the next card starts empty.
  The panel is a side panel from `md` up and a bottom sheet on phones;
  explaining and editing are disabled offline.
- **Cross-origin write protection:** API mutations reject browser Origins
  whose host is not the requested `Host`, unless `ALLOWED_ORIGINS` names them.
  `*` only enables CORS reads, never arbitrary cross-origin writes. Only the
  host is compared: a proxy that ends HTTPS passes it on, while the scheme is
  lost. So nothing relies on `X-Forwarded-*` (the image trusted it from any
  peer before 0.21.0, which would let everyone choose the address that failed
  sign-ins are counted for). Browsers send Origin with every write, so one
  without it is refused unless it has an API key, which no other site can make
  a browser send. The Vite development proxy preserves Host too.
- **Signing in (`services/auth.py`, `auth_middleware.py`):** one account, the
  pattern of life-hub and batzen, with the same password format.
  - *Required since 0.24.0*, without a switch, so nobody can turn it off by
    accident. `required` in the answer of `/api/auth/session` is always true:
    pages from 0.21.0 to 0.23.1 can still be open or in the cache of the service
    worker and show the sign-in only when it is set.
  - *Before the body:* an ASGI middleware decides, not a FastAPI dependency,
    because FastAPI reads the whole upload before it asks its dependencies.
    Every `/api/` route is closed unless it is in `OPEN_ROUTES`; a test walks
    through all of them.
  - *API keys (`services/api_keys.py`):* one kind, read-only, because no
    program writes. `KEY_ROUTES` lists what they reach; everything else answers
    403. When a key comes along, only the key counts and not the cookie. life-hub
    and the Obsidian plugin rely on these answers, so the addresses stay without
    `v1`, fields are only added, and a test holds on to what they read. The
    cards of a deck are readable for assistants that ask questions from them;
    rating, editing and explaining stay closed, so an assistant cannot change
    the schedule or cost money.
  - *Races:* a session is only issued, and a password only changed, while the
    password hash that was checked is still the stored one, in one transaction.
    The fixed ID of the user lets one of two setups win.
  - *Cookie:* `scio_session` lives 400 days, the session on the server 90 days
    from its last use, extended at most once a day. `Secure` follows the scheme
    in `Origin` (or `Referer`), because over plain HTTP the browser would drop
    the cookie.
  - *Expired while a page is open* (`lib/sessionGate.ts`): the server has done
    nothing with a refused request, so what the user did waits for the sign-in
    and is sent again. "Later" ends the waiting, the page keeps what was typed.
    What refreshes in the background never opens the sheet and keeps the page
    as it is; a bar says that the sign-in expired. A page opened without a
    connection counts as open too: studying may have begun before the server
    can say that nobody is signed in.
  - *Ratings and notes* are safe on the device and never wait for the sign-in:
    a 401 stops the rating log like a lost connection and counts no attempt.
    Up to 0.20.0 a 401 deleted a rating for good, and the service worker can
    show such a version once more after an update. Requests to rate a card
    without the header `X-Scio-Client` therefore get a 503, which old versions
    survive.
  - *No connection* is not an expired sign-in: nothing asks, nothing is
    signed out.
- **Content Security Policy (`main.py`):** pages load nothing from other hosts.
  Scripts are strict, so the theme before the first paint is a file
  (`public/theme.js`) and fonts are never embedded as data URLs
  (`vite.config.ts`). Styles may be inline, because the note editor and the
  charts set them. Pictures of other websites in lecture notes are listed as
  links above the text (`lib/foreignImages.ts`); the editor shows a quiet frame for
  them and does not ask for them (`proxyDomURL`), the note keeps the address. `/docs` is off, because it
  loads scripts from another host; `DEBUG=true` brings it back for development.
