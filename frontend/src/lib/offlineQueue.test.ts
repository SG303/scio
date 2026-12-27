import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { FlashcardStudy, ReviewResponse, StudyQueueResponse } from '@/types'

const submitReview = vi.fn()
vi.mock('@/services/api', async () => {
  const actual = await vi.importActual<typeof import('@/services/api')>('@/services/api')
  return { ...actual, flashcardsApi: { submitReview: (...args: unknown[]) => submitReview(...args) } }
})

const { ApiError } = await import('@/services/api')
const {
  MAX_SYNC_ATTEMPTS,
  OfflineStorageError,
  cacheStudyQueue,
  canStartOfflineStudy,
  discardStuckReviews,
  flushOfflineReviews,
  getCachedStudyQueue,
  getPendingReviewCount,
  getStuckReviewCount,
  queueOfflineReview,
  saveRating,
  updateCachedStudyQueues,
  studyableQueue,
} = await import('./offlineQueue')

class MemoryStorage {
  data = new Map<string, string>()
  failWrites = false
  getItem(key: string) {
    return this.data.get(key) ?? null
  }
  setItem(key: string, value: string) {
    if (this.failWrites) throw new DOMException('full', 'QuotaExceededError')
    this.data.set(key, value)
  }
  get length() {
    return this.data.size
  }
  key(index: number) {
    return [...this.data.keys()][index] ?? null
  }
  removeItem(key: string) {
    this.data.delete(key)
  }
}

let storage: MemoryStorage
beforeEach(() => {
  storage = new MemoryStorage()
  vi.stubGlobal('localStorage', storage)
  submitReview.mockReset()
})
afterEach(() => vi.unstubAllGlobals())

const ok = (cardId: number, rating: number): ReviewResponse => ({
  card_id: cardId,
  rating,
  new_state: 'review',
  next_review_at: null,
  interval_days: 1,
})
const offline = () => new TypeError('Failed to fetch')
const rating = (over: Partial<Parameters<typeof saveRating>[0]> = {}) => ({
  cardId: 7,
  rating: 3 as const,
  timeTakenMs: 1000,
  sessionId: 1,
  clientReviewId: 'live-good-0001',
  ratedAt: Date.parse('2026-12-01T12:00:00Z'),
  ...over,
})
const queued = (over = {}) => ({
  cardId: 7,
  rating: 1 as const,
  timeTakenMs: 900,
  sessionId: 1,
  queuedAt: Date.parse('2026-12-01T11:50:00Z'),
  clientReviewId: 'offline-again01',
  ...over,
})

const card = (id: number, over: Partial<FlashcardStudy> = {}): FlashcardStudy => ({
  id,
  front: `Q${id}`,
  back: `A${id}`,
  state: 'review',
  ...over,
})
const queueOf = (...cards: FlashcardStudy[]): StudyQueueResponse => ({
  deck_id: 1,
  total_cards: cards.length,
  cards,
})
const cachedIds = (key: string | number) => getCachedStudyQueue(key)?.cards.map((c) => c.id)

describe('cached study queues', () => {
  it('drops a rated card from every cached queue, its deck and mixed ones', () => {
    cacheStudyQueue(1, queueOf(card(7), card(8)))
    cacheStudyQueue('mixed:1,2', queueOf(card(9), card(7)))
    cacheStudyQueue(3, queueOf(card(5)))

    updateCachedStudyQueues(7, null)

    expect(cachedIds(1)).toEqual([8])
    expect(getCachedStudyQueue(1)?.total_cards).toBe(1)
    expect(cachedIds('mixed:1,2')).toEqual([9])
    expect(cachedIds(3)).toEqual([5])
  })

  it('moves a card that is still being learned to the end, in its new state', () => {
    cacheStudyQueue(1, queueOf(card(7, { state: 'new' }), card(8)))
    cacheStudyQueue('mixed:1,2', queueOf(card(7, { state: 'new', deck_title: 'Planets' }), card(9)))

    updateCachedStudyQueues(7, card(7, { state: 'learning', deck_title: 'Planets' }))

    expect(cachedIds(1)).toEqual([8, 7])
    expect(getCachedStudyQueue(1)?.cards[1]).toMatchObject({ state: 'learning' })
    expect(getCachedStudyQueue(1)?.cards[1].deck_title).toBeUndefined()
    expect(getCachedStudyQueue('mixed:1,2')?.cards[1].deck_title).toBe('Planets')
  })

  it('leaves out cards whose rating still waits on this device', () => {
    queueOfflineReview(queued({ cardId: 7 }))
    expect(studyableQueue(queueOf(card(7), card(8)), null)).toMatchObject({
      total_cards: 1,
      cards: [{ id: 8 }],
      withheld: [7],
    })
  })

  it('keeps a card that is in a learning step after exactly the waiting rating', () => {
    queueOfflineReview(queued({ cardId: 7, clientReviewId: 'again-0001' }))
    const server = queueOf(card(7, { state: 'new' }), card(8))
    const learning = card(7, { state: 'learning', rated_by: 'again-0001' })
    const ids = (queue: StudyQueueResponse) => queue.cards.map((c) => `${c.id} ${c.state}`)

    const kept = studyableQueue(server, queueOf(learning))
    expect(ids(kept)).toEqual(['8 review', '7 learning'])
    expect(kept.withheld).toEqual([])

    // A later rating is waiting too: the copy no longer tells its state
    queueOfflineReview(queued({ cardId: 7, clientReviewId: 'good-00002' }))
    expect(studyableQueue(server, queueOf(learning)).withheld).toEqual([7])
  })
})

describe('saveRating', () => {
  it('does not wait forever for a server that never answers', async () => {
    vi.useFakeTimers()
    let answer = (_: ReviewResponse) => {}
    try {
      queueOfflineReview(queued())
      submitReview.mockImplementation(() => new Promise((resolve) => (answer = resolve)))
      const outcome = saveRating(rating())
      await vi.advanceTimersByTimeAsync(3000)
      expect(await outcome).toEqual({ status: 'queued' })
      expect(submitReview).toHaveBeenCalledTimes(1)
      expect(JSON.parse(storage.getItem('scio:offline:reviews')!)).toMatchObject([
        { clientReviewId: 'offline-again01' },
        { clientReviewId: 'live-good-0001' },
      ])
    } finally {
      vi.useRealTimers()
      answer(ok(7, 1)) // ends the running flush, there is only one for all tests
      await flushOfflineReviews()
    }
  })

  it('replays a queued offline Again before a live Good of the same card', async () => {
    queueOfflineReview(queued())
    submitReview.mockImplementation((cardId, r) => Promise.resolve(ok(cardId, r)))

    const outcome = await saveRating(rating())

    expect(outcome.status).toBe('saved')
    expect(submitReview.mock.calls.map((c) => [c[1], c[4].clientReviewId])).toEqual([
      [1, 'offline-again01'],
      [3, 'live-good-0001'],
    ])
    // The replay is dated to when it was given; the live rating is not
    expect(submitReview.mock.calls[0][4].reviewedAt).toBe('2026-12-01T11:50:00.000Z')
    expect(submitReview.mock.calls[1][4].reviewedAt).toBeUndefined()
    expect(getPendingReviewCount()).toBe(0)
  })

  it('queues behind older ratings that still cannot be sent', async () => {
    queueOfflineReview(queued())
    submitReview.mockRejectedValue(offline())

    expect(await saveRating(rating())).toEqual({ status: 'queued' })
    expect(submitReview).toHaveBeenCalledTimes(1) // only the flush attempt
    expect(getPendingReviewCount()).toBe(2)
  })

  it('queues a rating with its id when the server is unreachable', async () => {
    submitReview.mockRejectedValue(offline())
    expect(await saveRating(rating())).toEqual({ status: 'queued' })

    submitReview.mockReset().mockImplementation((cardId, r) => Promise.resolve(ok(cardId, r)))
    expect(await flushOfflineReviews()).toBe(1)
    expect(submitReview.mock.calls[0][4].clientReviewId).toBe('live-good-0001')
  })

  it('throws HTTP errors for a retry and keeps nothing queued', async () => {
    submitReview.mockRejectedValue(new ApiError('boom', 500))
    await expect(saveRating(rating())).rejects.toBeInstanceOf(ApiError)
    expect(getPendingReviewCount()).toBe(0)
  })

  it('reports when the browser refuses to keep an offline rating', async () => {
    submitReview.mockRejectedValue(offline())
    storage.failWrites = true
    await expect(saveRating(rating())).rejects.toBeInstanceOf(OfflineStorageError)
  })
})

describe('flushOfflineReviews', () => {
  it('gives entries from before rating ids a stable id', async () => {
    queueOfflineReview(queued({ clientReviewId: undefined }))
    submitReview.mockRejectedValueOnce(offline())
    await flushOfflineReviews()
    submitReview.mockResolvedValueOnce(ok(7, 1))
    await flushOfflineReviews()
    const ids = submitReview.mock.calls.map((c) => c[4].clientReviewId)
    expect(ids[0]).toMatch(/^legacy-7-\d+$/)
    expect(ids[1]).toBe(ids[0])
  })

  it('keeps server errors in order, counts attempts and stops at the limit', async () => {
    queueOfflineReview(queued())
    queueOfflineReview(queued({ cardId: 8, clientReviewId: 'offline-later1' }))
    submitReview.mockRejectedValue(new ApiError('unavailable', 503))

    for (let i = 0; i < MAX_SYNC_ATTEMPTS; i++) await flushOfflineReviews()
    // The second entry is never sent before the first one
    expect(submitReview.mock.calls.every((c) => c[0] === 7)).toBe(true)
    expect(getStuckReviewCount()).toBe(1)

    submitReview.mockClear()
    await flushOfflineReviews()
    expect(submitReview).not.toHaveBeenCalled() // waits for the user

    submitReview.mockImplementation((cardId, r) => Promise.resolve(ok(cardId, r)))
    expect(await flushOfflineReviews({ force: true })).toBe(2)
    expect(getPendingReviewCount()).toBe(0)
  })

  it('discards only the stuck ratings', async () => {
    queueOfflineReview(queued({ attempts: MAX_SYNC_ATTEMPTS }))
    queueOfflineReview(queued({ cardId: 8, clientReviewId: 'offline-later1' }))
    discardStuckReviews()
    expect(getPendingReviewCount()).toBe(1)
    expect(getStuckReviewCount()).toBe(0)
  })

  it('drops permanent errors and retries a completed session without it', async () => {
    queueOfflineReview(queued())
    queueOfflineReview(queued({ cardId: 8, clientReviewId: 'offline-later1' }))
    submitReview
      .mockRejectedValueOnce(new ApiError('Card not found', 404))
      .mockRejectedValueOnce(new ApiError('Study session already completed', 400))
      .mockResolvedValueOnce(ok(8, 1))

    expect(await flushOfflineReviews()).toBe(1)
    expect(submitReview.mock.calls[2][3]).toBeUndefined() // no session id
    expect(getPendingReviewCount()).toBe(0)
  })
})

const cachedQueue = {
  deck_id: 42,
  total_cards: 1,
  cards: [{ id: 7, front: 'Question', back: 'Answer', state: 'new' }],
}

describe('canStartOfflineStudy', () => {
  it('allows a cached queue to start after a network failure during session lookup', () => {
    expect(canStartOfflineStudy(new TypeError('Failed to fetch'), cachedQueue)).toBe(true)
  })

  it('does not hide an API error as offline mode', () => {
    expect(canStartOfflineStudy(new Error('Deck not found'), cachedQueue)).toBe(false)
  })

  it('requires a previously cached study queue', () => {
    expect(canStartOfflineStudy(new TypeError('Failed to fetch'), null)).toBe(false)
  })
})
