import { parseApiDate } from '@/lib/utils'
import type { FlashcardStudy, ReviewResponse } from '@/types'

/**
 * In-session learning loop (Anki-style). The server queue is loaded once;
 * cards still in a learning or relearning step after a rating wait here
 * until they are due and are then shown again in the same session.
 */

export interface WaitingCard {
  card: FlashcardStudy
  /** When the card is due again (epoch ms) */
  dueAt: number
}

export interface NextCard {
  card: FlashcardStudy
  /** Shown before it is due, because nothing else is left */
  early: boolean
  queue: FlashcardStudy[]
  waiting: WaitingCard[]
}

/**
 * The next card to show: a waiting card that is due (earliest first), else
 * the next card of the server queue, else the earliest waiting card ahead of
 * time (learn ahead). null when nothing is left: the session is done.
 */
export function pickNextCard(
  queue: FlashcardStudy[],
  waiting: WaitingCard[],
  nowMs: number,
): NextCard | null {
  const sorted = [...waiting].sort((a, b) => a.dueAt - b.dueAt)
  const [first, ...rest] = sorted
  if (first && first.dueAt <= nowMs) {
    return { card: first.card, early: false, queue, waiting: rest }
  }
  if (queue.length > 0) {
    return { card: queue[0], early: false, queue: queue.slice(1), waiting: sorted }
  }
  if (first) {
    return { card: first.card, early: true, queue, waiting: rest }
  }
  return null
}

/**
 * Whether a rated card comes back in this session, and when.
 *
 * Online, the review response says where the card went. Offline there is
 * none: the card's own preview for this rating tells the next step, and the
 * card comes back without previews (its buttons show "—"), because they
 * cannot be computed without the server.
 */
export function requeueAfterRating(
  card: FlashcardStudy,
  rating: 1 | 2 | 3 | 4,
  response: ReviewResponse | null,
  nowMs: number,
): WaitingCard | null {
  if (response) {
    if (response.new_state === 'review' || !response.next_review_at) return null
    const dueAt = parseApiDate(response.next_review_at).getTime()
    if (!Number.isFinite(dueAt)) return null
    return {
      card: { ...card, state: response.new_state, interval_previews: response.interval_previews },
      dueAt,
    }
  }
  const preview = card.interval_previews?.[rating]
  if (!preview || preview.state === 'review' || preview.interval_minutes == null) return null
  return {
    card: { ...card, state: preview.state, interval_previews: null },
    dueAt: nowMs + preview.interval_minutes * 60_000,
  }
}

/**
 * The session loop as the study page keeps it: the rest of the server
 * queue, learning cards waiting to come back, the card on screen and how
 * often each card was shown.
 */
export interface StudyState {
  queue: FlashcardStudy[]
  waiting: WaitingCard[]
  current: { card: FlashcardStudy; attempt: number; early: boolean } | null
  attempts: Record<number, number>
  reviewsDone: number
}

export function startStudy(cards: FlashcardStudy[]): StudyState {
  // The first pick never needs the clock: nothing is waiting yet
  const first = pickNextCard(cards, [], 0)
  return {
    queue: first?.queue ?? [],
    waiting: [],
    current: first ? { card: first.card, attempt: 1, early: false } : null,
    attempts: first ? { [first.card.id]: 1 } : {},
    reviewsDone: 0,
  }
}

/** After a rating: the next state, or null when the session is done. */
export function advanceStudy(
  state: StudyState,
  requeued: WaitingCard | null,
  nowMs: number,
): StudyState | null {
  const waiting = requeued ? [...state.waiting, requeued] : state.waiting
  const next = pickNextCard(state.queue, waiting, nowMs)
  if (!next) return null
  const attempt = (state.attempts[next.card.id] ?? 0) + 1
  return {
    queue: next.queue,
    waiting: next.waiting,
    current: { card: next.card, attempt, early: next.early },
    attempts: { ...state.attempts, [next.card.id]: attempt },
    reviewsDone: state.reviewsDone + 1,
  }
}

/**
 * React key of the card on screen: a new key remounts the card, so a card
 * shown again (even right after itself) starts with its answer hidden.
 */
export function studyCardKey(state: StudyState): string | null {
  return state.current ? `${state.current.card.id}-${state.current.attempt}` : null
}
