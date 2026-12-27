import { flashcardsApi, ApiError } from '@/services/api'
import { randomId } from '@/lib/randomId'
import type { FlashcardStudy, ReviewResponse, StudyQueueResponse } from '@/types'

/**
 * P6.4: offline studying support (single-user, localStorage-backed).
 *
 * - The study queue of each deck is cached on load and updated with every
 *   rating, so an offline session shows the cards that are still due.
 * - Ratings that cannot reach the server land in a queue and are replayed
 *   in order. Every rating carries a client_review_id, so a replay that
 *   already reached the server is not stored twice, and its reviewed_at, so
 *   it is scheduled from when it was given.
 * - While the queue is not empty, new ratings go through it (after a flush
 *   attempt): a live rating must never overtake an older queued one, or the
 *   older one (e.g. an Again) would be applied last or lost.
 *
 * Deliberately no IndexedDB or service-worker API coupling: the queue is
 * tiny (card id + rating + timing) and localStorage is sufficient.
 */

const QUEUE_PREFIX = 'scio:offline:queue:'
const REVIEWS_KEY = 'scio:offline:reviews'

/** Server errors (5xx, 429) are retried this often before the entry needs
 * a manual retry or discard. */
export const MAX_SYNC_ATTEMPTS = 5

export interface OfflineReview {
  cardId: number
  rating: 1 | 2 | 3 | 4
  timeTakenMs: number
  sessionId?: number | null
  /** When the rating was given (epoch ms) */
  queuedAt: number
  /** Missing in entries queued before ratings had ids */
  clientReviewId?: string
  /** Failed sync attempts with a server error */
  attempts?: number
}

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
 * A cached queue is sufficient to start a local-only learning session after a
 * reload. Restrict this to real network failures so a 404/permission error is
 * not masked as offline mode.
 */
export function canStartOfflineStudy(
  sessionCheckError: unknown,
  cachedQueue: StudyQueueResponse | null,
): boolean {
  return isNetworkError(sessionCheckError) && cachedQueue !== null
}

// ---------- study queue cache ----------

/** Returns false if the browser refused to store it (offline studying of
 * this deck is then not available). */
export function cacheStudyQueue(deckId: string | number, queue: StudyQueueResponse): boolean {
  try {
    localStorage.setItem(`${QUEUE_PREFIX}${deckId}`, JSON.stringify(queue))
    return true
  } catch {
    return false
  }
}

export function getCachedStudyQueue(deckId: string | number): StudyQueueResponse | null {
  try {
    const raw = localStorage.getItem(`${QUEUE_PREFIX}${deckId}`)
    return raw ? (JSON.parse(raw) as StudyQueueResponse) : null
  } catch {
    return null
  }
}

/**
 * After a rating: the card leaves every cached queue it is in (its deck and
 * mixed sessions), so a reload without a connection does not offer it again.
 * `again` is the card as it comes back in the session (still in a learning
 * step); it moves to the end.
 */
export function updateCachedStudyQueues(cardId: number, again: FlashcardStudy | null): void {
  try {
    const keys = Array.from({ length: localStorage.length }, (_, i) => localStorage.key(i))
    for (const key of keys) {
      if (!key?.startsWith(QUEUE_PREFIX)) continue
      const target = key.slice(QUEUE_PREFIX.length)
      const cached = getCachedStudyQueue(target)
      const old = cached?.cards.find((card) => card.id === cardId)
      if (!cached || !old) continue
      const rest = cached.cards.filter((card) => card.id !== cardId)
      // The deck name is only part of mixed queues
      const cards = again ? [...rest, { ...again, deck_title: old.deck_title }] : rest
      cacheStudyQueue(target, { ...cached, cards, total_cards: cards.length })
    }
  } catch {
    // storage blocked: there is no cached queue either
  }
}

// ---------- offline review queue ----------

const listeners = new Set<() => void>()

/** Notified whenever the queued ratings change (for usePendingReviews). */
export function subscribePendingReviews(listener: () => void): () => void {
  listeners.add(listener)
  return () => listeners.delete(listener)
}

function getReviews(): OfflineReview[] {
  try {
    const raw = localStorage.getItem(REVIEWS_KEY)
    return raw ? (JSON.parse(raw) as OfflineReview[]) : []
  } catch {
    return []
  }
}

function setReviews(reviews: OfflineReview[]): void {
  try {
    localStorage.setItem(REVIEWS_KEY, JSON.stringify(reviews))
  } catch {
    throw new OfflineStorageError()
  } finally {
    listeners.forEach((listener) => listener())
  }
}

/** The id sent for an entry; old entries get a stable id from their data. */
function reviewIdOf(review: OfflineReview): string {
  return review.clientReviewId ?? `legacy-${review.cardId}-${review.queuedAt}`
}

/** Change or remove exactly one entry, on the current localStorage state,
 * so entries queued while a flush is running are never touched. */
function updateQueuedReview(id: string, change: OfflineReview | null): void {
  setReviews(
    getReviews().flatMap((r) => (reviewIdOf(r) !== id ? [r] : change ? [change] : [])),
  )
}

/**
 * The queue without cards whose rating still waits on this device: whoever
 * loads or cached the queue does not know that rating yet and would have the
 * card rated a second time. Those cards are listed in `withheld`.
 *
 * Exception: a card that is still in a learning step after exactly that
 * rating. It belongs into the session, in the state the copy on this device
 * (`cached`) has it.
 */
export function studyableQueue(
  queue: StudyQueueResponse,
  cached: StudyQueueResponse | null,
): StudyQueueResponse & { withheld: number[] } {
  const lastRating = new Map(getReviews().map((r) => [r.cardId, reviewIdOf(r)]))
  const again: FlashcardStudy[] = []
  const withheld: number[] = []
  const open = queue.cards.filter((card) => {
    const rating = lastRating.get(card.id)
    if (rating === undefined) return true
    const learning = cached?.cards.find((c) => c.id === card.id && c.rated_by === rating)
    if (learning) again.push(learning)
    else withheld.push(card.id)
    return false
  })
  const cards = [...open, ...again]
  return { ...queue, cards, total_cards: cards.length, withheld }
}

/** How many of these cards have a rating that still waits on this device. */
export function countWaitingCards(cardIds: number[]): number {
  const waiting = new Set(getReviews().map((r) => r.cardId))
  return cardIds.filter((id) => waiting.has(id)).length
}

export function getPendingReviewCount(): number {
  return getReviews().length
}

/** Ratings that hit the attempt limit and wait for a manual retry or discard. */
export function getStuckReviewCount(): number {
  return getReviews().filter((r) => (r.attempts ?? 0) >= MAX_SYNC_ATTEMPTS).length
}

/** Throws OfflineStorageError if the browser refuses to store it. */
export function queueOfflineReview(review: OfflineReview): void {
  setReviews([...getReviews(), review])
}

/** Drop the ratings that hit the attempt limit (after the user confirmed). */
export function discardStuckReviews(): void {
  setReviews(getReviews().filter((r) => (r.attempts ?? 0) < MAX_SYNC_ATTEMPTS))
}

function submitQueued(review: OfflineReview, withSession: boolean): Promise<ReviewResponse> {
  return flashcardsApi.submitReview(
    review.cardId,
    review.rating,
    review.timeTakenMs,
    withSession ? review.sessionId ?? undefined : undefined,
    { clientReviewId: reviewIdOf(review), reviewedAt: new Date(review.queuedAt).toISOString() },
  )
}

/**
 * Replay queued reviews in order. Returns the number of synced reviews.
 *
 * Order matters for scheduling (each rating builds on the previous state),
 * so replay stops at the first network or server error (5xx/429) and keeps
 * that entry and all later ones. A server error counts as an attempt; at
 * MAX_SYNC_ATTEMPTS the automatic sync stops until the user retries (force)
 * or discards. A 400 for a completed session is retried once without the
 * session id. Other HTTP errors (404 deleted card, 409, 422) are permanent:
 * the entry is dropped.
 */
async function runFlush(force: boolean): Promise<number> {
  const reviews = getReviews()
  if (reviews.length === 0) return 0
  if (!force && (reviews[0].attempts ?? 0) >= MAX_SYNC_ATTEMPTS) return 0

  let synced = 0
  for (const review of reviews) {
    const id = reviewIdOf(review)
    try {
      try {
        await submitQueued(review, true)
      } catch (err) {
        if (err instanceof ApiError && err.status === 400 && review.sessionId != null) {
          // the session was completed in the meantime — keep the rating
          await submitQueued(review, false)
        } else {
          throw err
        }
      }
      synced += 1
      updateQueuedReview(id, null)
    } catch (err) {
      if (isNetworkError(err)) return synced
      if (isTransientServerError(err)) {
        updateQueuedReview(id, { ...review, attempts: (review.attempts ?? 0) + 1 })
        return synced
      }
      updateQueuedReview(id, null)
    }
  }
  return synced
}

// Only one flush may run at a time: overlapping flushes (session mount +
// 'online' event during connection flapping) would send the same reviews
// twice. While a flush is running, further calls receive the same promise.
let flushPromise: Promise<number> | null = null

export function flushOfflineReviews(options: { force?: boolean } = {}): Promise<number> {
  if (flushPromise) return flushPromise
  flushPromise = runFlush(options.force ?? false)
    .catch(() => 0) // storage refused an update; the entries stay as they were
    .finally(() => {
      flushPromise = null
    })
  return flushPromise
}

/** How long studying waits for the ratings on this device to be sent. */
const FLUSH_WAIT_MS = 3000

/**
 * Give the waiting ratings a moment to be sent. If the server does not
 * answer, the flush goes on in the background (there is never a second one)
 * and its ratings stay queued.
 */
export async function flushBriefly(): Promise<void> {
  let timer: ReturnType<typeof setTimeout> | undefined
  const timeout = new Promise<void>((resolve) => {
    timer = setTimeout(resolve, FLUSH_WAIT_MS)
  })
  await Promise.race([flushOfflineReviews(), timeout])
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
  | { status: 'queued' }

/**
 * Save one rating: live when possible, otherwise into the offline queue.
 * If older ratings are still queued, they are flushed first; if that does
 * not empty the queue, this rating is queued behind them. HTTP errors of the
 * live call are thrown (the caller offers a retry with the same id);
 * OfflineStorageError is thrown if the browser refuses to queue it.
 */
export async function saveRating(input: RatingInput): Promise<RatingOutcome> {
  const entry: OfflineReview = {
    cardId: input.cardId,
    rating: input.rating,
    timeTakenMs: input.timeTakenMs,
    sessionId: input.sessionId,
    queuedAt: input.ratedAt,
    clientReviewId: input.clientReviewId,
  }
  if (getPendingReviewCount() > 0) {
    await flushBriefly()
    if (getPendingReviewCount() > 0) {
      queueOfflineReview(entry)
      return { status: 'queued' }
    }
  }
  try {
    const response = await flashcardsApi.submitReview(
      input.cardId,
      input.rating,
      input.timeTakenMs,
      input.sessionId ?? undefined,
      { clientReviewId: input.clientReviewId },
    )
    return { status: 'saved', response }
  } catch (err) {
    if (!isNetworkError(err)) throw err
    queueOfflineReview(entry)
    return { status: 'queued' }
  }
}

/** A fresh id for one rating. */
export function newClientReviewId(): string {
  return randomId()
}
