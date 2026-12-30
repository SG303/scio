import { t } from '@/lib/i18n'
import type { FlashcardStudy, PracticeFilter } from '@/types'

/**
 * Practice rounds: go through cards of one or more decks without touching
 * their schedule. Nothing here talks to the server; Again puts the card back
 * a few cards later, every other rating finishes it for this round.
 */

export const PRACTICE_FILTERS: readonly PracticeFilter[] = ['all', 'weak', 'due_soon']

export const practiceFilterLabel = (filter: PracticeFilter): string =>
  ({ all: t.practice.all, weak: t.practice.weak, due_soon: t.practice.dueSoon })[filter]

/** Shown under the rating buttons instead of intervals */
export const practiceRatingHint = (rating: number): string =>
  rating === 1 ? t.practice.repeat : t.practice.finished

/** Again: the card comes back after this many other cards (or last). */
export const REPEAT_GAP = 3

export interface PracticeTarget {
  deckIds: number[]
  filter: PracticeFilter
}

/** Reads `?decks=1,2&filter=weak`; null if no valid deck is named. */
export function parsePracticeTarget(
  decksParam: string | null,
  filterParam: string | null,
): PracticeTarget | null {
  const ids = (decksParam ?? '')
    .split(',')
    .map(Number)
    .filter((id) => Number.isInteger(id) && id > 0)
  const deckIds = [...new Set(ids)].sort((a, b) => a - b)
  if (deckIds.length === 0) return null
  const filter = PRACTICE_FILTERS.find((f) => f === filterParam) ?? 'all'
  return { deckIds, filter }
}

/** Stable key for the query cache, independent of selection order. */
export function practiceDecksKey(deckIds: number[]): string {
  return [...deckIds].sort((a, b) => a - b).join(',')
}

export function practicePath(deckIds: number[], filter: PracticeFilter): string {
  return `/flashcards/practice?decks=${practiceDecksKey(deckIds)}&filter=${filter}`
}

export type PracticeStats = { again: number; hard: number; good: number; easy: number }

const STATS_KEYS = ['again', 'hard', 'good', 'easy'] as const

export interface PracticeState {
  /** Card on screen; null once the round is done */
  current: FlashcardStudy | null
  queue: FlashcardStudy[]
  /** Distinct cards in this round */
  cardCount: number
  /** Ratings given (a repeated card counts each time) */
  reviewsDone: number
  stats: PracticeStats
  /** Cards rated Again at least once, in the order they were first missed */
  missedIds: number[]
}

/** Fisher–Yates on a copy; `random` is injectable for tests. */
export function shuffle<T>(items: T[], random: () => number = Math.random): T[] {
  const result = [...items]
  for (let i = result.length - 1; i > 0; i--) {
    const j = Math.floor(random() * (i + 1))
    ;[result[i], result[j]] = [result[j], result[i]]
  }
  return result
}

export function startPractice(
  cards: FlashcardStudy[],
  random: () => number = Math.random,
): PracticeState {
  const [current = null, ...queue] = shuffle(cards, random)
  return {
    current,
    queue,
    cardCount: cards.length,
    reviewsDone: 0,
    stats: { again: 0, hard: 0, good: 0, easy: 0 },
    missedIds: [],
  }
}

/** Applies a rating to the current card and moves on. */
export function ratePractice(state: PracticeState, rating: 1 | 2 | 3 | 4): PracticeState {
  const { current } = state
  if (!current) return state
  const queue = [...state.queue]
  let missedIds = state.missedIds
  if (rating === 1) {
    queue.splice(Math.min(REPEAT_GAP, queue.length), 0, current)
    if (!missedIds.includes(current.id)) missedIds = [...missedIds, current.id]
  }
  const key = STATS_KEYS[rating - 1]
  const [next = null, ...rest] = queue
  return {
    ...state,
    current: next,
    queue: rest,
    reviewsDone: state.reviewsDone + 1,
    stats: { ...state.stats, [key]: state.stats[key] + 1 },
    missedIds,
  }
}

/** Ratings still ahead, repeats included (the current card counts). */
export function practiceRemaining(state: PracticeState): number {
  return state.queue.length + (state.current ? 1 : 0)
}
