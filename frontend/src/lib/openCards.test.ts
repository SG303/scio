import { describe, expect, it } from 'vitest'
import { isObsolete, openCards, waitingRatings, type LoggedRating, type StudyList } from './openCards'
import type { FlashcardStudy, ReviewResponse } from '@/types'

const NOW = Date.parse('2026-12-01T12:00:00Z')
const MINUTE = 60_000

const step = (minutes: number) => ({
  state: 'learning',
  interval_days: 0,
  next_review_at: '',
  interval_minutes: minutes,
})
const later = { state: 'review', interval_days: 4, next_review_at: '', interval_minutes: null }
const card = (id: number, extra: Partial<FlashcardStudy> = {}): FlashcardStudy => ({
  id,
  front: `Q${id}`,
  back: `A${id}`,
  state: 'new',
  interval_previews: { 1: step(1), 2: step(6), 3: step(10), 4: later },
  ...extra,
})
const list = (seq: number, ...ids: number[]): StudyList => ({ seq, cards: ids.map((id) => card(id)) })
const response = (extra: Partial<ReviewResponse> = {}): ReviewResponse => ({
  card_id: 1,
  rating: 4,
  new_state: 'review',
  next_review_at: '2026-12-05T04:00:00Z',
  interval_days: 4,
  ...extra,
})
const rated = (cardId: number, rating: 1 | 2 | 3 | 4, extra: Partial<LoggedRating> = {}): LoggedRating => ({
  cardId,
  rating,
  timeTakenMs: 1000,
  sessionId: 1,
  queuedAt: NOW,
  clientReviewId: `rating-of-${cardId}-${rating}`,
  ...extra,
})

/** The cards in the order they are shown when each one is rated Easy. */
function order(from: StudyList, log: LoggedRating[], now = NOW): number[] {
  const shown: number[] = []
  let ratings = log
  for (let i = 0; i < 20; i++) {
    const { next } = openCards(from, ratings, now)
    if (!next) return shown
    shown.push(next.card.id)
    ratings = [...ratings, rated(next.card.id, 4, { response: response(), confirmedSeq: 1000 })]
  }
  throw new Error('never done')
}

describe('openCards', () => {
  it('takes the cards of the list in order', () => {
    expect(order(list(1, 3, 1, 2), [])).toEqual([3, 1, 2])
    expect(openCards(list(1, 3, 1, 2), [], NOW)).toMatchObject({ count: 3, next: { early: false } })
  })

  it('is done when nothing is due or every card was rated', () => {
    expect(openCards(list(1), [], NOW)).toEqual({ next: null, count: 0 })
    expect(openCards(list(1, 1), [rated(1, 4)], NOW)).toEqual({ next: null, count: 0 })
  })

  it('leaves out a card whose rating still waits', () => {
    expect(order(list(5, 1, 2), [rated(1, 4)])).toEqual([2])
  })

  describe('a rating the server confirmed', () => {
    const confirmed = (confirmedSeq: number) => [rated(1, 4, { confirmedSeq, response: response() })]

    it('before the list was requested is part of the list: the card is due again', () => {
      expect(order(list(5, 1, 2), confirmed(4))).toEqual([1, 2])
    })

    it('while the list was on its way still counts', () => {
      expect(order(list(5, 1, 2), confirmed(6))).toEqual([2])
    })

    it('after the list arrived counts', () => {
      expect(order(list(5, 1, 2), confirmed(9))).toEqual([2])
    })

    it('counts for a list only from when that list was requested', () => {
      const log = confirmed(6)
      expect(order(list(5, 1), log)).toEqual([])
      expect(order(list(7, 1), log)).toEqual([1])
    })
  })

  it('counts a rating the server stored although its answer was lost', () => {
    // It still waits here. The next list may have the card (due again) or not
    const log = [rated(1, 4)]
    expect(order(list(8, 1, 2), log)).toEqual([2])
    expect(order(list(8, 2), log)).toEqual([2])
    // Sent again, the server answers with the card's state
    const answered = [rated(1, 4, { confirmedSeq: 9, response: response({ duplicate: true }) })]
    expect(order(list(8, 1, 2), answered)).toEqual([2])
  })

  it('offers a card again once its rating was discarded', () => {
    expect(order(list(5, 1, 2), [])).toEqual([1, 2])
  })

  it('offers a card once per list, also when it is in several', () => {
    const log = [rated(1, 4)]
    expect(order(list(3, 1, 2), log)).toEqual([2])
    expect(order(list(4, 9, 1), log)).toEqual([9])
  })

  describe('learning steps', () => {
    it('brings a card back when it is due, between the others', () => {
      const log = [rated(1, 1)] // again in one minute
      const cards = list(5, 1, 2, 3)
      expect(openCards(cards, log, NOW)).toMatchObject({ count: 3, next: { card: { id: 2 } } })
      expect(openCards(cards, log, NOW + 2 * MINUTE)).toMatchObject({
        next: { card: { id: 1, state: 'learning' }, early: false },
      })
    })

    it('shows it early when nothing else is left', () => {
      expect(openCards(list(5, 1), [rated(1, 1)], NOW)).toMatchObject({
        count: 1,
        next: { card: { id: 1 }, early: true },
      })
    })

    it('uses the state from the server once it is known', () => {
      const previews = { 3: later }
      const log = [
        rated(1, 1, {
          confirmedSeq: 6,
          response: response({
            rating: 1,
            new_state: 'relearning',
            next_review_at: '2026-12-01T12:10:00',
            interval_previews: previews,
          }),
        }),
      ]
      const cards = list(5, 1, 2)
      expect(openCards(cards, log, NOW + 9 * MINUTE).next?.card.id).toBe(2)
      expect(openCards(cards, log, NOW + 11 * MINUTE).next?.card).toMatchObject({
        id: 1,
        state: 'relearning',
        interval_previews: previews,
      })
    })

    it('starts each rating from the state the one before left', () => {
      // Again on the server, then Good without a connection: done, as the
      // server's previews said
      const again = rated(1, 1, {
        confirmedSeq: 6,
        response: response({ rating: 1, new_state: 'learning', next_review_at: '2026-12-01T12:01:00Z', interval_previews: { 3: later } }),
      })
      expect(openCards(list(5, 1), [again, rated(1, 3)], NOW).count).toBe(0)
      expect(openCards(list(5, 1), [again], NOW).count).toBe(1)
      // Without previews there is no next step to show
      expect(openCards(list(5, 1), [rated(1, 1), rated(1, 1)], NOW).count).toBe(0)
    })

    it('keeps the deck name of a mixed list', () => {
      const mixed = { seq: 5, cards: [card(1, { deck_title: 'Planets' })] }
      expect(openCards(mixed, [rated(1, 1)], NOW).next?.card.deck_title).toBe('Planets')
    })
  })
})

describe('waitingRatings', () => {
  it('counts ratings of the session and of cards in the list', () => {
    const log = [
      rated(1, 4, { sessionId: 7 }), // of this session, card not in the list
      rated(2, 4, { sessionId: null }), // from an offline start, card in the list
      rated(3, 4, { sessionId: 8 }), // another deck
      rated(2, 4, { sessionId: 7, confirmedSeq: 3 }), // saved
    ]
    expect(waitingRatings(7, list(5, 2), log)).toBe(2)
    expect(waitingRatings(null, list(5, 2), log)).toBe(1)
    expect(waitingRatings(7, null, log)).toBe(1)
    expect(waitingRatings(null, null, log)).toBe(0)
  })
})

describe('isObsolete', () => {
  const NEXT_DAY = NOW + 25 * 60 * MINUTE

  it('keeps an entry as long as a stored list was made without it', () => {
    const saved = rated(1, 4, { confirmedSeq: 6 })
    expect(isObsolete(saved, [list(7, 1), list(5, 1, 2)], NEXT_DAY)).toBe(false)
    expect(isObsolete(saved, [list(7, 1), list(5, 2)], NEXT_DAY)).toBe(true)
    expect(isObsolete(saved, [], NEXT_DAY)).toBe(true)
  })

  it('keeps every entry for a day, for lists that are still on their way', () => {
    expect(isObsolete(rated(1, 4, { confirmedSeq: 6 }), [], NOW + 60 * MINUTE)).toBe(false)
  })

  it('never drops a rating that waits', () => {
    expect(isObsolete(rated(1, 4), [], NEXT_DAY)).toBe(false)
    expect(isObsolete(rated(1, 4), [list(99, 1)], NEXT_DAY)).toBe(false)
  })
})
