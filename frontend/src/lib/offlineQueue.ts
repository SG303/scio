import { toast } from '@/components/Toaster'
import { flashcardsApi, ApiError, isSignedOut } from '@/services/api'
import { isObsolete, isWaiting, type LoggedRating, type StudyList } from '@/lib/openCards'
import { randomId } from '@/lib/randomId'
import { gate } from '@/lib/session'
import { withTimeLimit } from '@/lib/timeLimit'
import type { FlashcardStudy, ReviewResponse } from '@/types'

/**
 * P6.4: studying without a connection (single-user, localStorage-backed).
 *
 * - The study list of each deck is stored exactly as the server sent it.
 * - Every rating is written to the log before it is sent. There is one way to
 *   the server (flushOfflineReviews): oldest first, one at a time, so a rating
 *   never overtakes an older one. Every rating carries a client_review_id, so
 *   sending it again never stores it twice, and its time.
 * - A rating the server has stored stays in the log, marked as confirmed,
 *   until no list needs it.
 *
 * Which cards are open is not decided here but in lib/openCards.ts.
 *
 * Other tabs use the same storage: every change starts from what is stored at
 * that moment, never from an earlier copy.
 */

// Same key and entry format as before the log: ratings that waited during an
// update are found and sent
const LOG_KEY = 'scio:offline:reviews'
const LIST_PREFIX = 'scio:study:list:'
const SEQ_KEY = 'scio:study:seq'
// Up to 0.17.0: copies that may offer cards rated already
const OLD_LIST_PREFIX = 'scio:offline:queue:'

/** Server errors (5xx, 429) are retried this often before the entry needs
 * a manual retry or discard. */
export const MAX_SYNC_ATTEMPTS = 5

/** How long studying waits for ratings to be sent before it goes on. */
const SEND_WAIT_MS = 3000

/** The browser refused to store data (storage full, blocked or private mode). */
export class OfflineStorageError extends Error {
  constructor() {
    super('This browser could not save the rating on this device.')
  }
}

export function isNetworkError(err: unknown): boolean {
  // fetch only rejects with TypeError for network failures — HTTP errors
  // (like a 500) are handled by fetchApi and come back as Error with detail
  return err instanceof TypeError
}

function isTransientServerError(err: unknown): boolean {
  return err instanceof ApiError && (err.status >= 500 || err.status === 429)
}

/**
 * A stored list is sufficient to start a local-only learning session after a
 * reload. Restrict this to real network failures so a 404/permission error is
 * not masked as offline mode.
 */
export function canStartOfflineStudy(sessionCheckError: unknown, list: StudyList | null): boolean {
  return isUnavailable(sessionCheckError) && list !== null
}

/**
 * The server did nothing for now: no connection, or the sign-in has expired
 * and the user chose "Later". What was done waits on this device.
 */
export function isUnavailable(err: unknown): boolean {
  return isNetworkError(err) || isSignedOut(err)
}

function readJson<T>(key: string): T | null {
  try {
    const raw = localStorage.getItem(key)
    return raw ? (JSON.parse(raw) as T) : null
  } catch {
    return null
  }
}

/** False if the browser refused. */
function write(key: string, value: unknown): boolean {
  try {
    localStorage.setItem(key, JSON.stringify(value))
    return true
  } catch {
    return false
  }
}

function remove(key: string): void {
  try {
    localStorage.removeItem(key)
  } catch {
    // storage blocked: there is nothing to remove either
  }
}

function keysWith(prefix: string): string[] {
  try {
    return Array.from({ length: localStorage.length }, (_, i) => localStorage.key(i) ?? '').filter(
      (key) => key.startsWith(prefix),
    )
  } catch {
    return []
  }
}

// ---------- order of list requests and confirmations ----------

let lastSeq = 0

/** The next number: later events have higher ones, whatever the clock says. */
export function nextSeq(): number {
  lastSeq = Math.max(lastSeq, readJson<number>(SEQ_KEY) ?? 0) + 1
  write(SEQ_KEY, lastSeq)
  return lastSeq
}

// ---------- study lists ----------

// Lists the browser refused to store, for as long as the page is open
const unstoredLists = new Map<string, StudyList>()

export function readStudyList(target: string | number): StudyList | null {
  return unstoredLists.get(String(target)) ?? readJson<StudyList>(`${LIST_PREFIX}${target}`)
}

/**
 * Store a list as the server sent it. `seq` must come from nextSeq() before
 * the request. Returns false if the browser refused; the list then only works
 * until the page is closed.
 */
export function storeStudyList(target: string | number, cards: FlashcardStudy[], seq: number): boolean {
  const key = String(target)
  // An older request that arrives late must not replace a newer list
  if ((readStudyList(key)?.seq ?? 0) > seq) return !unstoredLists.has(key)
  const list = { cards, seq }
  const stored = write(LIST_PREFIX + key, list)
  if (stored) {
    unstoredLists.delete(key)
  } else {
    remove(LIST_PREFIX + key)
    unstoredLists.set(key, list)
  }

  const lists = keysWith(LIST_PREFIX).flatMap((k) => readJson<StudyList>(k) ?? [])
  lists.push(...unstoredLists.values())
  removeFromLog(readLog().filter((entry) => isObsolete(entry, lists, Date.now())).map(ratingId))
  return stored
}

/** After an update from 0.17.0 or older: its list copies are not used. */
export function removeOldListCopies(): void {
  keysWith(OLD_LIST_PREFIX).forEach(remove)
}

// ---------- rating log ----------

const listeners = new Set<() => void>()
const notify = () => listeners.forEach((listener) => listener())
const onStorage = (event: StorageEvent) => {
  if (event.key === LOG_KEY || event.key === null) notify()
}

/** Notified whenever the log changes, also from another tab. */
export function subscribePendingReviews(listener: () => void): () => void {
  if (listeners.size === 0) window.addEventListener('storage', onStorage)
  listeners.add(listener)
  return () => {
    listeners.delete(listener)
    if (listeners.size === 0) window.removeEventListener('storage', onStorage)
  }
}

// Changes the browser refused to store, for as long as the page is open
const unstoredEntries = new Map<string, LoggedRating>()
const removedEntries = new Set<string>()

/** The id sent for an entry; old entries get a stable id from their data. */
function ratingId(entry: LoggedRating): string {
  return entry.clientReviewId ?? `legacy-${entry.cardId}-${entry.queuedAt}`
}

const storedLog = () => readJson<LoggedRating[]>(LOG_KEY) ?? []

/** All ratings given on this device that a stored list may not know. */
export function readLog(): LoggedRating[] {
  const log = storedLog()
    .filter((entry) => !removedEntries.has(ratingId(entry)))
    .map((entry) => unstoredEntries.get(ratingId(entry)) ?? entry)
  const known = new Set(log.map(ratingId))
  return [...log, ...[...unstoredEntries.values()].filter((entry) => !known.has(ratingId(entry)))]
}

/** Add or replace one entry. False if the browser refused to store it. */
function putInLog(entry: LoggedRating): boolean {
  const id = ratingId(entry)
  removedEntries.delete(id)
  const log = storedLog()
  const isNew = !log.some((e) => ratingId(e) === id)
  const stored = write(LOG_KEY, isNew ? [...log, entry] : log.map((e) => (ratingId(e) === id ? entry : e)))
  if (stored) unstoredEntries.delete(id)
  else unstoredEntries.set(id, entry)
  notify()
  return stored
}

function removeFromLog(ids: string[]): void {
  if (ids.length === 0) return
  const stored = write(LOG_KEY, storedLog().filter((entry) => !ids.includes(ratingId(entry))))
  for (const id of ids) {
    unstoredEntries.delete(id)
    if (!stored) removedEntries.add(id)
  }
  notify()
}

/** Change an entry that still waits; one that is gone or confirmed stays so. */
function updateWaiting(id: string, change: Partial<LoggedRating>): void {
  const entry = readLog().find((e) => ratingId(e) === id)
  if (entry && isWaiting(entry)) putInLog({ ...entry, ...change })
}

const isStuck = (entry: LoggedRating) => isWaiting(entry) && (entry.attempts ?? 0) >= MAX_SYNC_ATTEMPTS

export function getPendingReviewCount(): number {
  return readLog().filter(isWaiting).length
}

/** Ratings that hit the attempt limit and wait for a manual retry or discard. */
export function getStuckReviewCount(): number {
  return readLog().filter(isStuck).length
}

/** Drop the ratings that hit the attempt limit (after the user confirmed). */
export function discardStuckReviews(): void {
  removeFromLog(readLog().filter(isStuck).map(ratingId))
}

// ---------- sending ----------

/** When signing out: the cards of these lists should not stay readable. */
export function removeStudyLists(): void {
  unstoredLists.clear()
  keysWith(LIST_PREFIX).forEach(remove)
}

/** For a rating that is lost while its card is no longer on screen. */
export function reportLostRating(): void {
  toast.error('A rating could not be saved. Its card keeps its old schedule.')
}

// Ratings being given right now, with what became of them. The server dates
// them itself; all others are sent with the time they were given.
const live = new Map<string, ReviewResponse | Error | null>()

async function send(entry: LoggedRating): Promise<ReviewResponse> {
  const id = ratingId(entry)
  const reviewedAt = live.has(id) ? undefined : new Date(entry.queuedAt).toISOString()
  // If the server stored it although no answer came, the next attempt has the
  // same id
  const submit = (sessionId?: number) =>
    withTimeLimit((signal) =>
      flashcardsApi.submitReview(entry.cardId, entry.rating, entry.timeTakenMs, sessionId, {
        clientReviewId: id,
        reviewedAt,
        signal,
      }),
    )
  try {
    return await submit(entry.sessionId ?? undefined)
  } catch (err) {
    // the session was completed in the meantime — keep the rating
    if (err instanceof ApiError && err.status === 400 && entry.sessionId != null) return submit()
    throw err
  }
}

let running: Promise<number> | null = null
let runningSince = 0
let lastError: unknown = null

/**
 * Send the waiting ratings, oldest first. Order matters for scheduling (each
 * rating builds on the state before), so it stops at the first network or
 * server error (5xx/429) and keeps that entry and all later ones. A server
 * error counts as an attempt; at MAX_SYNC_ATTEMPTS the automatic sync stops
 * until the user retries (force) or discards. After an expired sign-in (401)
 * everything waits, however often it is tried; the sheet to sign in opens for a
 * rating given right now, never for older ones sent in the background. Other
 * HTTP errors (404 deleted card, 409, 422) are permanent: the entry is dropped,
 * and the user is told.
 */
async function sendWaiting(force: boolean): Promise<number> {
  lastError = null
  let synced = 0
  for (;;) {
    const entry = readLog().find(isWaiting)
    if (!entry || (!force && isStuck(entry))) {
      running = null // a rating logged from here on needs a new run
      return synced
    }
    const id = ratingId(entry)
    try {
      const response = await send(entry)
      updateWaiting(id, { confirmedSeq: nextSeq(), confirmedAt: Date.now(), response })
      if (live.has(id)) live.set(id, response)
      synced += 1
    } catch (err) {
      lastError = err
      if (isNetworkError(err)) return synced
      if (isSignedOut(err)) {
        if (live.has(id)) gate.remind()
        return synced
      }
      if (isTransientServerError(err)) {
        updateWaiting(id, { attempts: (entry.attempts ?? 0) + 1 })
        return synced
      }
      removeFromLog([id])
      // The study page offers a retry if it still waits for this one
      if (live.has(id)) live.set(id, err instanceof Error ? err : new Error(String(err)))
      else reportLostRating()
    }
  }
}

/**
 * Only one run at a time: overlapping runs (session mount + 'online' event
 * during connection flapping) would send the same ratings twice. While one is
 * running, further calls receive the same promise. Returns the number of
 * ratings the server has stored.
 */
export function flushOfflineReviews(options: { force?: boolean } = {}): Promise<number> {
  if (running) return running
  runningSince = Date.now()
  const run = sendWaiting(options.force ?? false).finally(() => {
    if (running === run) running = null
  })
  running = run
  return run
}

/** Send, but go on after a moment if the server does not answer. */
async function flushBriefly(): Promise<void> {
  const run = flushOfflineReviews()
  let timer: ReturnType<typeof setTimeout> | undefined
  const patience = new Promise<void>((resolve) => {
    timer = setTimeout(resolve, Math.max(0, runningSince + SEND_WAIT_MS - Date.now()))
  })
  await Promise.race([run, patience])
  clearTimeout(timer)
}

export interface RatingInput {
  cardId: number
  rating: 1 | 2 | 3 | 4
  timeTakenMs: number
  sessionId: number | null
  /** The same id for every retry of this rating */
  clientReviewId: string
  /** When the rating was given (epoch ms) */
  ratedAt: number
}

export type RatingOutcome =
  | { status: 'saved'; response: ReviewResponse }
  /** Kept on this device; `offline` if the server could not be reached */
  | { status: 'queued'; offline: boolean }

/**
 * Save one rating: into the log, then to the server behind the ratings that
 * already wait. Throws if the server refuses it for good, and an
 * OfflineStorageError if it is neither on the server nor in the storage.
 */
export async function saveRating(input: RatingInput): Promise<RatingOutcome> {
  const id = input.clientReviewId
  live.set(id, null)
  try {
    const stored = putInLog({
      cardId: input.cardId,
      rating: input.rating,
      timeTakenMs: input.timeTakenMs,
      sessionId: input.sessionId,
      queuedAt: input.ratedAt,
      clientReviewId: id,
    })
    await flushBriefly()
    const result = live.get(id)
    if (result instanceof Error) throw result
    if (result) return { status: 'saved', response: result }
    if (!stored) {
      removeFromLog([id])
      throw new OfflineStorageError()
    }
    return { status: 'queued', offline: isNetworkError(lastError) }
  } finally {
    live.delete(id)
  }
}

/** A fresh id for one rating. */
export function newClientReviewId(): string {
  return randomId()
}
