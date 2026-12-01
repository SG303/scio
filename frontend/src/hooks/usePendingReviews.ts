import { useSyncExternalStore } from 'react'
import {
  getPendingReviewCount,
  getStuckReviewCount,
  subscribePendingReviews,
} from '@/lib/offlineQueue'

// A string snapshot keeps useSyncExternalStore stable between changes
const snapshot = () => `${getPendingReviewCount()}:${getStuckReviewCount()}`

/** Ratings waiting in the offline queue, and how many need a manual retry. */
export function usePendingReviews(): { pending: number; stuck: number } {
  const value = useSyncExternalStore(subscribePendingReviews, snapshot, () => '0:0')
  const [pending, stuck] = value.split(':').map(Number)
  return { pending, stuck }
}
