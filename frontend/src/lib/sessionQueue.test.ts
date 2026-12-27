import { describe, expect, it } from 'vitest'
import {
  pickNextCard,
  requeueAfterRating,
  showNext,
  studyCardKey,
  type WaitingCard,
} from './sessionQueue'
import type { FlashcardStudy, ReviewResponse } from '@/types'

const NOW = Date.parse('2026-12-01T12:00:00Z')
const card = (id: number, extra: Partial<FlashcardStudy> = {}): FlashcardStudy => ({
  id,
  front: `Q${id}`,
  back: `A${id}`,
  state: 'new',
  ...extra,
})
const wait = (id: number, minutesFromNow: number): WaitingCard => ({
  card: card(id, { state: 'learning' }),
  dueAt: NOW + minutesFromNow * 60_000,
})

describe('pickNextCard', () => {
  it('takes the server queue in order', () => {
    const next = pickNextCard([card(1), card(2)], [], NOW)
    expect(next?.card.id).toBe(1)
    expect(next?.early).toBe(false)
    expect(next?.queue.map((c) => c.id)).toEqual([2])
  })

  it('shows a due learning card before the queue, earliest first', () => {
    const next = pickNextCard([card(1)], [wait(8, -1), wait(9, -5)], NOW)
    expect(next?.card.id).toBe(9)
    expect(next?.queue.map((c) => c.id)).toEqual([1])
    expect(next?.waiting.map((w) => w.card.id)).toEqual([8])
  })

  it('keeps learning cards waiting while they are not due', () => {
    const next = pickNextCard([card(1)], [wait(9, 5)], NOW)
    expect(next?.card.id).toBe(1)
    expect(next?.waiting.map((w) => w.card.id)).toEqual([9])
  })

  it('learns ahead when the queue is empty, marked as early', () => {
    const next = pickNextCard([], [wait(9, 10), wait(8, 1)], NOW)
    expect(next?.card.id).toBe(8)
    expect(next?.early).toBe(true)
    expect(next?.waiting.map((w) => w.card.id)).toEqual([9])
  })

  it('is done when nothing is left', () => {
    expect(pickNextCard([], [], NOW)).toBeNull()
  })

  it('can show the same card twice in a row when it is the only one left', () => {
    const rated = card(5, {
      interval_previews: {
        1: { state: 'learning', interval_days: 0, next_review_at: '', interval_minutes: 1 },
      },
    })
    const waiting = requeueAfterRating(rated, 1, null, NOW)
    expect(pickNextCard([], waiting ? [waiting] : [], NOW)?.card.id).toBe(5)
  })
})

describe('requeueAfterRating', () => {
  const response = (extra: Partial<ReviewResponse>): ReviewResponse => ({
    card_id: 1,
    rating: 1,
    new_state: 'learning',
    next_review_at: '2026-12-01T12:01:00',
    interval_days: 0,
    ...extra,
  })

  it('brings learning and relearning cards back at their due time', () => {
    const back = requeueAfterRating(card(1), 1, response({}), NOW)
    expect(back?.dueAt).toBe(NOW + 60_000) // naive API time parsed as UTC
    expect(back?.card.state).toBe('learning')
    const relearn = requeueAfterRating(
      card(1, { state: 'review' }),
      1,
      response({ new_state: 'relearning', next_review_at: '2026-12-01T12:10:00Z', interval_days: 7 }),
      NOW,
    )
    expect(relearn?.dueAt).toBe(NOW + 10 * 60_000)
  })

  it('takes the new previews from the response', () => {
    const previews = {
      1: { state: 'learning', interval_days: 0, next_review_at: '2026-12-01T12:01:00Z', interval_minutes: 1 },
    }
    const back = requeueAfterRating(card(1), 1, response({ interval_previews: previews }), NOW)
    expect(back?.card.interval_previews).toEqual(previews)
  })

  it('lets review cards leave the session', () => {
    expect(requeueAfterRating(card(1), 3, response({ new_state: 'review', interval_days: 1 }), NOW)).toBeNull()
  })

  it('offline: uses the card preview and drops previews for the next showing', () => {
    const rated = card(1, {
      interval_previews: {
        2: { state: 'learning', interval_days: 0, next_review_at: '', interval_minutes: 6 },
        4: { state: 'review', interval_days: 4, next_review_at: '', interval_minutes: null },
      },
    })
    const back = requeueAfterRating(rated, 2, null, NOW)
    expect(back?.dueAt).toBe(NOW + 6 * 60_000)
    expect(back?.card.interval_previews).toBeNull()
    expect(requeueAfterRating(rated, 4, null, NOW)).toBeNull()
    // Without previews (an old cached queue) the card is not brought back
    expect(requeueAfterRating(card(2), 1, null, NOW)).toBeNull()
  })
})

describe('showNext', () => {
  const open = (id: number, count: number) => ({ next: { card: card(id), early: false }, count })

  it('shows the same card twice in a row under a new key (it starts hidden)', () => {
    const start = showNext(null, open(5, 2))
    const next = showNext({ ...start, reviewsDone: 1 }, open(5, 1))
    expect(studyCardKey(start)).toBe('5-1')
    expect(studyCardKey(next)).toBe('5-2')
    expect(next).toMatchObject({ reviewsDone: 1, remaining: 1 })
  })

  it('has no card when none is open', () => {
    const none = { next: null, count: 0 }
    expect(showNext(null, none).current).toBeNull()
    expect(showNext({ ...showNext(null, open(5, 1)), reviewsDone: 1 }, none)).toMatchObject({
      current: null,
      reviewsDone: 1,
      remaining: 0,
    })
  })
})
