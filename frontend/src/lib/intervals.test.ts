import { describe, expect, it } from 'vitest'
import { formatIntervalShort, formatNextReview } from './intervals'

const NOW = Date.parse('2026-11-30T12:00:00Z')

describe('formatIntervalShort', () => {
  it('shows minutes for learning and relearning previews', () => {
    expect(
      formatIntervalShort({
        state: 'learning',
        interval_days: 0,
        next_review_at: '2026-11-30T12:06:00Z',
        interval_minutes: 6,
      }),
    ).toBe('6m')
    // The lapse target (40 days) is never shown while relearning
    expect(
      formatIntervalShort({
        state: 'relearning',
        interval_days: 40,
        next_review_at: '2026-11-30T12:15:00Z',
        interval_minutes: 15,
      }),
    ).toBe('15m')
  })

  it('shows days, months and years for review previews', () => {
    const review = (days: number) => ({
      state: 'review',
      interval_days: days,
      next_review_at: '2026-12-01T12:00:00Z',
      interval_minutes: null,
    })
    expect(formatIntervalShort(review(1))).toBe('1d')
    expect(formatIntervalShort(review(29))).toBe('29d')
    expect(formatIntervalShort(review(45))).toBe('1.5mo')
    expect(formatIntervalShort(review(400))).toBe('1.1y')
  })

  it('shows a dash when no preview is available', () => {
    expect(formatIntervalShort(undefined)).toBe('—')
    expect(formatIntervalShort(null)).toBe('—')
  })
})

describe('formatNextReview', () => {
  it('uses interval_days for review cards, not the time difference', () => {
    // 23 hours away, but scheduled as a 1-day interval
    expect(formatNextReview('review', '2026-12-01T11:00:00Z', 1, NOW)).toBe('1 day')
    expect(formatNextReview('review', '2026-12-06T12:00:00Z', 6, NOW)).toBe('6 days')
  })

  it('uses next_review_at for relearning cards, never the stored target', () => {
    expect(formatNextReview('relearning', '2026-11-30T12:10:00Z', 25, NOW)).toBe('10 minutes')
    expect(formatNextReview('learning', '2026-11-30T12:01:00Z', 0, NOW)).toBe('1 minute')
  })

  it('reads timestamps without a zone as UTC', () => {
    expect(formatNextReview('learning', '2026-11-30T12:10:00', 0, NOW)).toBe('10 minutes')
  })

  it('falls back to under a minute', () => {
    expect(formatNextReview('learning', null, 0, NOW)).toBe('under a minute')
    expect(formatNextReview('learning', '2026-11-30T11:59:00Z', 0, NOW)).toBe('under a minute')
  })
})
