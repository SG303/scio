import { describe, expect, it } from 'vitest'
import { calculateFlashcardGenerationTokens, formatDay, formatTime, parseApiDate } from './utils'
import { setLanguage } from './i18n'

describe('calculateFlashcardGenerationTokens', () => {
  it('uses a single call for up to 30 cards', () => {
    expect(calculateFlashcardGenerationTokens(['a'.repeat(4000)], 30)).toEqual({
      inputTokens: 1500,
      outputTokens: 3000,
      numBatches: 1,
    })
  })

  it('batches larger requests by 25 and resends the input per batch', () => {
    expect(calculateFlashcardGenerationTokens([], 50)).toEqual({
      inputTokens: 1000,
      outputTokens: 5000,
      numBatches: 2,
    })
  })
})

describe('parseApiDate', () => {
  const utc = Date.UTC(2026, 9, 20, 20, 12, 21, 484)

  it('parses a naive API datetime as UTC', () => {
    expect(parseApiDate('2026-10-20T20:12:21.484349').getTime()).toBe(utc)
  })

  it('keeps a datetime with Z unchanged', () => {
    expect(parseApiDate('2026-10-20T20:12:21.484Z').getTime()).toBe(utc)
  })

  it('honours an explicit offset', () => {
    expect(parseApiDate('2026-10-20T20:12:21.484+00:00').getTime()).toBe(utc)
    expect(parseApiDate('2026-10-20T22:12:21.484+02:00').getTime()).toBe(utc)
    expect(parseApiDate('2026-10-20T15:12:21.484-0500').getTime()).toBe(utc)
  })
})

describe('dates and times', () => {
  // Local time of 2026-10-20 20:12 UTC in whatever zone runs the test
  const instant = new Date(Date.UTC(2026, 9, 20, 20, 12, 21))

  it('read a naive API datetime as UTC, like one with Z', () => {
    for (const value of ['2026-10-20T20:12:21.484349', '2026-10-20T20:12:21Z']) {
      expect(formatTime(value)).toBe(formatTime(instant))
      expect(formatDay(value)).toBe(formatDay(instant))
    }
  })

  it('are written the Swiss way in both languages', () => {
    const noon = new Date(2026, 1, 9, 14, 5)
    expect([formatDay(noon), formatTime(noon)]).toEqual(['9 Feb 2026', '14:05'])
    setLanguage('de')
    expect([formatDay(noon), formatTime(noon)]).toEqual(['09.02.2026', '14:05'])
    setLanguage('en')
  })
})
