import { describe, expect, it } from 'vitest'
import {
  parsePracticeTarget,
  practicePath,
  practiceRemaining,
  ratePractice,
  startPractice,
  type PracticeState,
} from './practice'
import type { FlashcardStudy } from '@/types'

const card = (id: number): FlashcardStudy => ({ id, front: `Q${id}`, back: `A${id}`, state: 'review' })
// random() = 0.999… keeps Fisher–Yates from swapping: the order stays as given
const keepOrder = () => 0.999999
const ids = (state: PracticeState) => [state.current?.id, ...state.queue.map((c) => c.id)]

describe('parsePracticeTarget', () => {
  it('accepts one deck or several, sorted and without duplicates', () => {
    expect(parsePracticeTarget('5', 'weak')).toEqual({ deckIds: [5], filter: 'weak' })
    expect(parsePracticeTarget('3,1,3', 'due_soon')).toEqual({ deckIds: [1, 3], filter: 'due_soon' })
  })

  it('falls back to all cards for an unknown filter and rejects missing decks', () => {
    expect(parsePracticeTarget('2', 'bogus')?.filter).toBe('all')
    expect(parsePracticeTarget('x', 'all')).toBeNull()
    expect(parsePracticeTarget(null, null)).toBeNull()
  })

  it('builds the same path regardless of selection order', () => {
    expect(practicePath([9, 4], 'weak')).toBe('/flashcards/practice?decks=4,9&filter=weak')
  })
})

describe('practice round', () => {
  it('brings a card rated Again back after three other cards', () => {
    let state = startPractice([1, 2, 3, 4, 5].map(card), keepOrder)
    state = ratePractice(state, 1)
    expect(ids(state)).toEqual([2, 3, 4, 1, 5])
    expect(state.missedIds).toEqual([1])
  })

  it('puts a missed card last when fewer cards are left', () => {
    let state = startPractice([1, 2].map(card), keepOrder)
    state = ratePractice(state, 1)
    expect(ids(state)).toEqual([2, 1])
  })

  it('finishes a card with Hard, Good or Easy without repeating it', () => {
    let state = startPractice([1, 2, 3].map(card), keepOrder)
    state = ratePractice(state, 2)
    state = ratePractice(state, 3)
    state = ratePractice(state, 4)
    expect(state.current).toBeNull()
    expect(state.missedIds).toEqual([])
    expect(state.stats).toEqual({ again: 0, hard: 1, good: 1, easy: 1 })
  })

  it('counts every rating but remembers a card as missed once', () => {
    let state = startPractice([card(1)], keepOrder)
    state = ratePractice(state, 1)
    state = ratePractice(state, 1)
    expect(state.current?.id).toBe(1)
    state = ratePractice(state, 3)
    expect(state.current).toBeNull()
    expect(state.reviewsDone).toBe(3)
    expect(state.missedIds).toEqual([1])
    expect(practiceRemaining(state)).toBe(0)
  })

  it('shuffles the cards and handles an empty round', () => {
    const shuffled = startPractice([1, 2, 3].map(card), () => 0)
    expect(ids(shuffled).sort()).toEqual([1, 2, 3])
    expect(ids(shuffled)).not.toEqual([1, 2, 3])
    expect(startPractice([]).current).toBeNull()
  })
})
