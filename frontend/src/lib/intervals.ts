import { t } from '@/lib/i18n'
import { parseApiDate } from '@/lib/utils'
import type { IntervalPreview } from '@/types'

// Review cards are scheduled in days (interval_days); learning and
// relearning cards in minutes. A relearning card's interval_days is the
// target for returning to review, never its wait, so it is not shown.

/** Short label for a rating button: "1m", "6m", "1d", "3.2mo", "1.5y". */
export function formatIntervalShort(preview: IntervalPreview | null | undefined): string {
  if (!preview) return '—'
  if (preview.state === 'review') return formatDaysShort(preview.interval_days)
  if (preview.interval_minutes == null) return '—'
  return formatMinutesShort(preview.interval_minutes)
}

function formatMinutesShort(minutes: number): string {
  if (minutes < 60) return t.interval.shortMinutes(Math.max(1, Math.round(minutes)))
  return t.interval.shortHours(Math.round(minutes / 60))
}

function formatDaysShort(days: number): string {
  if (days < 30) return t.interval.shortDays(days)
  if (days < 365) return t.interval.shortMonths(trimDecimal(days / 30))
  return t.interval.shortYears(trimDecimal(days / 365))
}

function trimDecimal(value: number): string {
  return String(Math.round(value * 10) / 10)
}

/** Long form after a rating: "6 days", "10 minutes", "under a minute". */
export function formatNextReview(
  state: string,
  nextReviewAt: string | null,
  intervalDays: number,
  nowMs: number,
): string {
  if (state === 'review') return t.interval.days(intervalDays)
  if (!nextReviewAt) return t.interval.now
  const minutes = Math.round((parseApiDate(nextReviewAt).getTime() - nowMs) / 60000)
  if (!Number.isFinite(minutes) || minutes < 1) return t.interval.now
  if (minutes < 60) return t.interval.minutes(minutes)
  return t.interval.hours(Math.round(minutes / 60))
}
