import { pickNextCard, requeueAfterRating, type WaitingCard } from '@/lib/sessionQueue'
import type { FlashcardStudy, ReviewResponse } from '@/types'

/**
 * Which cards of a deck are still open, derived from two things that are only
 * ever stored as they are: the list the server sent and the log of ratings
 * given on this device. No other place decides this, and nothing filtered is
 * stored.
 *
 * `seq` numbers (a counter, not a clock) tell whether the server knew a
 * rating when it made the list.
 */

/** The study list of one deck or mix, exactly as the server sent it. */
export interface StudyList {
  cards: FlashcardStudy[]
  /** Taken when the list was requested, not when it arrived */
  seq: number
}

/** One rating given on this device. Written before it is sent. */
export interface LoggedRating {
  cardId: number
  rating: 1 | 2 | 3 | 4
  timeTakenMs: number
  sessionId?: number | null
  /** When the rating was given (epoch ms) */
  queuedAt: number
  /** Missing in entries from before ratings had ids */
  clientReviewId?: string
  /** Failed attempts with a server error */
  attempts?: number
  /** Set once the server has stored the rating; missing = it waits */
  confirmedSeq?: number
  /** When that was (epoch ms), only for tidying up */
  confirmedAt?: number
  /** The server's answer: the card's state after the rating */
  response?: ReviewResponse
}

/** The rating has not reached the server, as far as this device knows. */
export const isWaiting = (entry: LoggedRating): boolean => entry.confirmedSeq === undefined

/**
 * Whether a list was made without a rating. A rating confirmed before the
 * list was requested is part of the list. One that waits, or was confirmed
 * while the list was on its way, may not be.
 */
const isNewerThan = (entry: LoggedRating, list: StudyList): boolean =>
  entry.confirmedSeq === undefined || entry.confirmedSeq > list.seq

export interface OpenCards {
  /** The card to show next; null when none is open */
  next: { card: FlashcardStudy; early: boolean } | null
  /** Open cards, learning cards that come back later included */
  count: number
}

export function openCards(list: StudyList, log: LoggedRating[], now: number): OpenCards {
  const queue: FlashcardStudy[] = []
  const waiting: WaitingCard[] = []
  for (const card of list.cards) {
    const ratings = log.filter((entry) => entry.cardId === card.id && isNewerThan(entry, list))
    if (ratings.length === 0) {
      queue.push(card)
      continue
    }
    // Replay them: each rating starts from the state the one before left
    let back: WaitingCard | null = null
    for (const { rating, response, queuedAt } of ratings) {
      back = requeueAfterRating(back?.card ?? card, rating, response ?? null, queuedAt)
    }
    if (back) waiting.push(back)
  }
  const next = pickNextCard(queue, waiting, now)
  return {
    next: next && { card: next.card, early: next.early },
    count: queue.length + waiting.length,
  }
}

/**
 * Ratings a session still waits for: given in it, or for a card of its list.
 * While there are any, the session must not be completed.
 */
export function waitingRatings(
  sessionId: number | null,
  list: StudyList | null,
  log: LoggedRating[],
): number {
  return log.filter(
    (entry) =>
      isWaiting(entry) &&
      ((sessionId !== null && entry.sessionId === sessionId) ||
        list?.cards.some((card) => card.id === entry.cardId)),
  ).length
}

const DAY_MS = 24 * 60 * 60 * 1000

/**
 * Whether no list needs the entry any more. Waiting ones always stay, and
 * every one stays for a day after it was confirmed: a list requested before
 * may still be on its way, also in another tab.
 */
export function isObsolete(entry: LoggedRating, lists: StudyList[], now: number): boolean {
  return (
    !isWaiting(entry) &&
    now - (entry.confirmedAt ?? entry.queuedAt) > DAY_MS &&
    !lists.some(
      (list) => isNewerThan(entry, list) && list.cards.some((card) => card.id === entry.cardId),
    )
  )
}
