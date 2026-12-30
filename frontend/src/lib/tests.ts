import type { Test } from '@/types'

/** Average of the finished tests in percent; null without any. */
export function averageScore(tests: Test[]): number | null {
  const scores = tests.filter((test) => test.status === 'completed').map((test) => test.score ?? 0)
  if (scores.length === 0) return null
  return Math.round(scores.reduce((sum, score) => sum + score, 0) / scores.length)
}
