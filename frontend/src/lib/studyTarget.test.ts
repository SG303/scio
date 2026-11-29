import { describe, expect, it } from 'vitest'
import { mixedStudyPath, parseStudyTarget, studyTargetKey, studyTargetPath } from './studyTarget'

describe('parseStudyTarget', () => {
  it('reads a single deck from the route parameter', () => {
    expect(parseStudyTarget('7', null)).toEqual({ kind: 'deck', deckId: 7 })
    expect(parseStudyTarget('abc', null)).toBeNull()
  })

  it('reads mixed decks sorted and without duplicates', () => {
    expect(parseStudyTarget(undefined, '3,1,3')).toEqual({ kind: 'mixed', deckIds: [1, 3] })
  })

  it('needs at least two valid decks for a mixed session', () => {
    expect(parseStudyTarget(undefined, '4')).toBeNull()
    expect(parseStudyTarget(undefined, '4,x,4')).toBeNull()
    expect(parseStudyTarget(undefined, null)).toBeNull()
  })
})

describe('study target keys and paths', () => {
  it('keeps single-deck keys unchanged so existing offline caches still match', () => {
    expect(studyTargetKey({ kind: 'deck', deckId: 5 })).toBe('5')
  })

  it('gives the same mixed key and path regardless of selection order', () => {
    expect(studyTargetKey({ kind: 'mixed', deckIds: [1, 2] })).toBe('mixed:1,2')
    expect(mixedStudyPath([2, 1])).toBe('/flashcards/study?decks=1,2')
    expect(studyTargetPath(parseStudyTarget(undefined, mixedStudyPath([9, 4]).split('=')[1])!))
      .toBe('/flashcards/study?decks=4,9')
  })
})
