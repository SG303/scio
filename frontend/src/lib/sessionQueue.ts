import type { OpenCards } from '@/lib/openCards'
import { parseApiDate } from '@/lib/utils'
import type { FlashcardStudy, ReviewResponse } from '@/types'

/**
 * In-session learning loop (Anki-style). Cards still in a learning or
 * relearning step after a rating wait until they are due and are then shown
 * again in the same session.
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
 * What the study page keeps of a running session: the card on screen and
 * counters. Which card comes next is always asked anew (lib/openCards.ts).
 */
export interface StudyState {
  /** null: no card is open */
  current: { card: FlashcardStudy; attempt: number; early: boolean } | null
  /** How often each card was shown */
  attempts: Record<number, number>
  reviewsDone: number
  /** Open cards, the one on screen included */
  remaining: number
}

/** Show the next open card; `state` is null at the start of a session. */
export function showNext(state: StudyState | null, open: OpenCards): StudyState {
  const { attempts = {}, reviewsDone = 0 } = state ?? {}
  if (!open.next) return { current: null, attempts, reviewsDone, remaining: 0 }
  const { card, early } = open.next
  const attempt = (attempts[card.id] ?? 0) + 1
  return {
    current: { card, attempt, early },
    attempts: { ...attempts, [card.id]: attempt },
    reviewsDone,
    remaining: open.count,
  }
}

/**
 * React key of the card on screen: a new key remounts the card, so a card
 * shown again (even right after itself) starts with its answer hidden.
 */
export function studyCardKey(state: StudyState): string | null {
  return state.current ? `${state.current.card.id}-${state.current.attempt}` : null
}
