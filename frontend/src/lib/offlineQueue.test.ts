import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { openCards, type LoggedRating } from './openCards'
import type { FlashcardStudy, ReviewResponse } from '@/types'

const submitReview = vi.fn()
vi.mock('@/services/api', async () => {
  const actual = await vi.importActual<typeof import('@/services/api')>('@/services/api')
  return { ...actual, flashcardsApi: { submitReview: (...args: unknown[]) => submitReview(...args) } }
})

const showError = vi.fn()
vi.mock('@/components/Toaster', () => ({ toast: { error: (text: string) => showError(text) } }))

const LOG = 'scio:offline:reviews'

class MemoryStorage {
  data = new Map<string, string>()
  failWrites = false
  get length() {
    return this.data.size
  }
  key(index: number) {
    return [...this.data.keys()][index] ?? null
  }
  getItem(key: string) {
    return this.data.get(key) ?? null
  }
  setItem(key: string, value: string) {
    if (this.failWrites) throw new DOMException('full', 'QuotaExceededError')
    this.data.set(key, value)
  }
  removeItem(key: string) {
    this.data.delete(key)
  }
}

let storage: MemoryStorage
let ApiError: typeof import('@/services/api').ApiError
let queue: typeof import('./offlineQueue')

/** The module as a freshly opened page (or another tab) has it. */
async function openPage() {
  vi.resetModules()
  ;({ ApiError } = await import('@/services/api'))
  return import('./offlineQueue')
}

beforeEach(async () => {
  storage = new MemoryStorage()
  vi.stubGlobal('localStorage', storage)
  submitReview.mockReset()
  showError.mockReset()
  queue = await openPage()
})
afterEach(() => {
  vi.unstubAllGlobals()
  vi.useRealTimers()
})

const ok = (cardId: number, rating: number, extra: Partial<ReviewResponse> = {}): ReviewResponse => ({
  card_id: cardId,
  rating,
  new_state: 'review',
  next_review_at: null,
  interval_days: 1,
  ...extra,
})
const serverWorks = () =>
  submitReview.mockReset().mockImplementation((cardId, r) => Promise.resolve(ok(cardId, r)))
const offline = () => new TypeError('Failed to fetch')
const RATED_AT = Date.parse('2026-12-01T12:00:00Z')
const rating = (over: Partial<Parameters<typeof queue.saveRating>[0]> = {}) => ({
  cardId: 7,
  rating: 3 as const,
  timeTakenMs: 1000,
  sessionId: 1,
  clientReviewId: 'live-good-0001',
  ratedAt: RATED_AT,
  ...over,
})
const queued = (over: Partial<LoggedRating> = {}): LoggedRating => ({
  cardId: 7,
  rating: 1,
  timeTakenMs: 900,
  sessionId: 1,
  queuedAt: Date.parse('2026-12-01T11:50:00Z'),
  clientReviewId: 'offline-again01',
  ...over,
})
const card = (id: number): FlashcardStudy => ({ id, front: `Q${id}`, back: `A${id}`, state: 'review' })
const setLog = (...entries: LoggedRating[]) => storage.data.set(LOG, JSON.stringify(entries))
const storedIds = () =>
  (JSON.parse(storage.data.get(LOG) ?? '[]') as LoggedRating[]).map((e) => e.clientReviewId)
const sentIds = () => submitReview.mock.calls.map((call) => call[4].clientReviewId)
const openIds = (target: string | number, page = queue) => {
  const list = page.readStudyList(target)!
  const { next, count } = openCards(list, page.readLog(), RATED_AT)
  return { next: next?.card.id ?? null, count }
}

describe('saveRating', () => {
  it('sends a waiting Again before a live Good of the same card', async () => {
    setLog(queued())
    serverWorks()

    const outcome = await queue.saveRating(rating())

    expect(outcome.status).toBe('saved')
    expect(submitReview.mock.calls.map((c) => [c[1], c[4].clientReviewId])).toEqual([
      [1, 'offline-again01'],
      [3, 'live-good-0001'],
    ])
    // The older one is dated to when it was given; the live rating is not
    expect(submitReview.mock.calls[0][4].reviewedAt).toBe('2026-12-01T11:50:00.000Z')
    expect(submitReview.mock.calls[1][4].reviewedAt).toBeUndefined()
    expect(queue.getPendingReviewCount()).toBe(0)
  })

  it('waits behind older ratings that still cannot be sent', async () => {
    setLog(queued())
    submitReview.mockRejectedValue(offline())

    expect(await queue.saveRating(rating())).toEqual({ status: 'queued', offline: true })
    expect(sentIds()).toEqual(['offline-again01']) // only the oldest is tried
    expect(queue.getPendingReviewCount()).toBe(2)
  })

  it('is in the storage before it is sent', async () => {
    submitReview.mockImplementation((cardId, r) => {
      expect(storedIds()).toEqual(['live-good-0001'])
      return Promise.resolve(ok(cardId, r))
    })
    expect((await queue.saveRating(rating())).status).toBe('saved')
  })

  it('keeps a rating with its id and time when the server is unreachable', async () => {
    submitReview.mockRejectedValue(offline())
    expect(await queue.saveRating(rating())).toEqual({ status: 'queued', offline: true })

    serverWorks()
    queue = await openPage() // after a reload
    expect(await queue.flushOfflineReviews()).toBe(1)
    expect(submitReview.mock.calls[0][4]).toMatchObject({
      clientReviewId: 'live-good-0001',
      reviewedAt: '2026-12-01T12:00:00.000Z',
    })
  })

  it('lets a rating wait when the server has a problem', async () => {
    submitReview.mockRejectedValue(new ApiError('boom', 500))
    expect(await queue.saveRating(rating())).toEqual({ status: 'queued', offline: false })
    expect(queue.getPendingReviewCount()).toBe(1)
  })

  it('throws when the server refuses a rating for good, and keeps nothing', async () => {
    submitReview.mockRejectedValue(new ApiError('Card not found', 404))
    await expect(queue.saveRating(rating())).rejects.toBeInstanceOf(ApiError)
    expect(storedIds()).toEqual([])
    expect(queue.getPendingReviewCount()).toBe(0)
    expect(showError).not.toHaveBeenCalled() // the page shows it on the card
  })

  it('says so when a rating is refused after studying went on', async () => {
    vi.useFakeTimers()
    let refuse: (reason: Error) => void = () => {}
    submitReview.mockImplementation(() => new Promise((_, reject) => (refuse = reject)))
    const outcome = queue.saveRating(rating())
    await vi.advanceTimersByTimeAsync(3000)
    expect((await outcome).status).toBe('queued')
    refuse(new ApiError('Card not found', 404))
    await vi.advanceTimersByTimeAsync(0)
    expect(showError).toHaveBeenCalledTimes(1)
    expect(queue.readLog()).toEqual([])
  })

  it('does not wait long for a server that never answers', async () => {
    vi.useFakeTimers()
    submitReview.mockImplementation(() => new Promise(() => {}))
    const first = queue.saveRating(rating())
    await vi.advanceTimersByTimeAsync(3000)
    expect(await first).toEqual({ status: 'queued', offline: false })

    // The next one does not wait again, is not sent past the first one and
    // does not start a second run
    const second = queue.saveRating(rating({ cardId: 8, clientReviewId: 'live-good-0002' }))
    await vi.advanceTimersByTimeAsync(0)
    expect(await second).toEqual({ status: 'queued', offline: false })
    expect(sentIds()).toEqual(['live-good-0001'])
    expect(storedIds()).toEqual(['live-good-0001', 'live-good-0002'])
  })
})

describe('a browser that cannot store anything', () => {
  beforeEach(() => {
    storage.failWrites = true
  })

  it('does not take a rating for saved unless the server has it', async () => {
    submitReview.mockRejectedValue(offline())
    await expect(queue.saveRating(rating())).rejects.toBeInstanceOf(queue.OfflineStorageError)
    expect(queue.readLog()).toEqual([])

    submitReview.mockReset().mockRejectedValue(new ApiError('Busy', 503))
    await expect(queue.saveRating(rating())).rejects.toBeInstanceOf(queue.OfflineStorageError)
    expect(queue.readLog()).toEqual([])
  })

  it('still studies with the server, each card once', async () => {
    serverWorks()
    expect(queue.storeStudyList(1, [card(7), card(8)], queue.nextSeq())).toBe(false)
    expect((await queue.saveRating(rating())).status).toBe('saved')
    expect(openIds(1)).toEqual({ next: 8, count: 1 })
  })

  it('takes the rating on the second try, also when storing works again', async () => {
    submitReview.mockRejectedValue(offline())
    queue.storeStudyList(1, [card(7), card(8)], queue.nextSeq())
    await expect(queue.saveRating(rating())).rejects.toThrow()
    storage.failWrites = false
    expect((await queue.saveRating(rating())).status).toBe('queued')
    expect(storedIds()).toEqual(['live-good-0001'])
    expect(openIds(1)).toEqual({ next: 8, count: 1 })
  })

  it('removes the older list it cannot replace', async () => {
    storage.failWrites = false
    queue.storeStudyList(1, [card(7)], queue.nextSeq())
    storage.failWrites = true
    queue.storeStudyList(1, [card(8)], queue.nextSeq())
    expect(openIds(1).next).toBe(8)
    expect((await openPage()).readStudyList(1)).toBeNull()
  })
})

describe('flushOfflineReviews', () => {
  it('gives entries from before rating ids a stable id', async () => {
    setLog(queued({ clientReviewId: undefined }))
    submitReview.mockRejectedValueOnce(offline())
    await queue.flushOfflineReviews()
    submitReview.mockResolvedValueOnce(ok(7, 1))
    await queue.flushOfflineReviews()
    const ids = sentIds()
    expect(ids[0]).toMatch(/^legacy-7-\d+$/)
    expect(ids[1]).toBe(ids[0])
    expect(queue.getPendingReviewCount()).toBe(0)
  })

  it('keeps server errors in order, counts attempts and stops at the limit', async () => {
    setLog(queued(), queued({ cardId: 8, clientReviewId: 'offline-later1' }))
    submitReview.mockRejectedValue(new ApiError('unavailable', 503))

    for (let i = 0; i < queue.MAX_SYNC_ATTEMPTS; i++) await queue.flushOfflineReviews()
    // The second entry is never sent before the first one
    expect(submitReview.mock.calls.every((c) => c[0] === 7)).toBe(true)
    expect(queue.getStuckReviewCount()).toBe(1)

    submitReview.mockClear()
    await queue.flushOfflineReviews()
    expect(submitReview).not.toHaveBeenCalled() // waits for the user

    serverWorks()
    expect(await queue.flushOfflineReviews({ force: true })).toBe(2)
    expect(queue.getPendingReviewCount()).toBe(0)
  })

  it('gives up a request without an answer and sends it again with the same id', async () => {
    vi.useFakeTimers()
    setLog(queued(), queued({ cardId: 8, clientReviewId: 'offline-later1' }))
    // As fetch does: rejects with the abort, not with a TypeError
    submitReview.mockImplementation(
      (...args) =>
        new Promise((_, reject) => {
          const { signal } = args[4] as { signal: AbortSignal }
          signal.addEventListener('abort', () => reject(signal.reason))
        }),
    )
    const run = queue.flushOfflineReviews()
    await vi.advanceTimersByTimeAsync(14_999)
    expect(submitReview).toHaveBeenCalledTimes(1)
    await vi.advanceTimersByTimeAsync(1)
    expect(await run).toBe(0)
    expect(queue.getPendingReviewCount()).toBe(2) // both still wait, no attempt counted
    expect(queue.readLog()[0].attempts).toBeUndefined()

    serverWorks()
    expect(await queue.flushOfflineReviews()).toBe(2)
    expect(sentIds()).toEqual(['offline-again01', 'offline-later1'])
    expect(showError).not.toHaveBeenCalled()
  })

  it('discards only the stuck ratings', async () => {
    setLog(
      queued({ attempts: queue.MAX_SYNC_ATTEMPTS }),
      queued({ cardId: 8, clientReviewId: 'offline-later1' }),
      queued({ cardId: 9, clientReviewId: 'saved-0000001', confirmedSeq: 1, attempts: queue.MAX_SYNC_ATTEMPTS }),
    )
    queue.discardStuckReviews()
    expect(storedIds()).toEqual(['offline-later1', 'saved-0000001'])
    expect(queue.getStuckReviewCount()).toBe(0)
  })

  it('drops permanent errors and retries a completed session without it', async () => {
    setLog(queued(), queued({ cardId: 8, clientReviewId: 'offline-later1' }))
    submitReview
      .mockRejectedValueOnce(new ApiError('Card not found', 404))
      .mockRejectedValueOnce(new ApiError('Study session already completed', 400))
      .mockResolvedValueOnce(ok(8, 1))

    expect(await queue.flushOfflineReviews()).toBe(1)
    expect(submitReview.mock.calls[2][3]).toBeUndefined() // no session id
    expect(showError).toHaveBeenCalledTimes(1) // for the one that was refused
    expect(queue.getPendingReviewCount()).toBe(0)
  })

  it('sends a rating from the study day before with its own time', async () => {
    // Rated at 03:55, sent after the study day changed at 04:00
    setLog(queued({ queuedAt: Date.parse('2026-12-02T03:55:00Z') }))
    serverWorks()
    vi.useFakeTimers({ now: Date.parse('2026-12-02T09:00:00Z'), toFake: ['Date'] })
    await queue.flushOfflineReviews()
    expect(submitReview.mock.calls[0][4].reviewedAt).toBe('2026-12-02T03:55:00.000Z')
    expect(submitReview.mock.calls[0][3]).toBe(1) // still in its session
  })

  it('sends a rating again whose answer was lost, and stores the answer', async () => {
    queue.storeStudyList(1, [card(7), card(8)], queue.nextSeq())
    submitReview.mockRejectedValue(offline()) // the server has it, the answer never came
    await queue.saveRating(rating())
    // The next list may still offer the card
    queue.storeStudyList(1, [card(7), card(8)], queue.nextSeq())
    expect(openIds(1)).toEqual({ next: 8, count: 1 })

    submitReview.mockReset().mockResolvedValue(ok(7, 3, { duplicate: true }))
    expect(await queue.flushOfflineReviews()).toBe(1)
    expect(sentIds()).toEqual(['live-good-0001'])
    expect(openIds(1)).toEqual({ next: 8, count: 1 })
    expect(queue.getPendingReviewCount()).toBe(0)
  })
})

describe('after the sign-in expired (401)', () => {
  const signedOut = () => new ApiError('Not done', 401, 'not_signed_in')
  const rating = (cardId: number, clientReviewId: string) => ({
    cardId,
    rating: 3 as const,
    timeTakenMs: 1000,
    sessionId: 5,
    clientReviewId,
    ratedAt: Date.now(),
  })
  let gate: typeof import('./session').gate

  beforeEach(async () => {
    ;({ gate } = await import('./session'))
  })

  it('keeps a rating given right now and asks to sign in once', async () => {
    submitReview.mockRejectedValue(signedOut())
    expect(await queue.saveRating(rating(7, 'a'))).toEqual({ status: 'queued', offline: false })
    expect(gate.getState().asking).toBe(true)
    gate.later()

    expect(await queue.saveRating(rating(8, 'b'))).toEqual({ status: 'queued', offline: false })
    expect(gate.getState().asking).toBe(false)
    expect(queue.getPendingReviewCount()).toBe(2)
    expect(showError).not.toHaveBeenCalled()
  })

  it('never opens the sheet for older ratings, and never gives them up', async () => {
    submitReview.mockRejectedValue(signedOut())
    await queue.saveRating(rating(7, 'a'))
    gate.signedIn()
    for (let i = 0; i <= queue.MAX_SYNC_ATTEMPTS; i++) expect(await queue.flushOfflineReviews()).toBe(0)
    expect(gate.getState().asking).toBe(false)
    expect(queue.getStuckReviewCount()).toBe(0)
    expect(queue.getPendingReviewCount()).toBe(1)
  })

  it('sends them in order after signing in, also after a second expiry', async () => {
    submitReview.mockRejectedValue(signedOut())
    await queue.saveRating(rating(7, 'a'))
    await queue.saveRating(rating(8, 'b'))
    submitReview.mockReset()
    submitReview.mockImplementationOnce(async (id: number, given: number) => ok(id, given))
    submitReview.mockRejectedValueOnce(signedOut())
    expect(await queue.flushOfflineReviews()).toBe(1)
    expect(queue.getPendingReviewCount()).toBe(1)

    expect(submitReview.mock.calls.map((call) => call[4].clientReviewId)).toEqual(['a', 'b'])
    serverWorks()
    expect(await queue.flushOfflineReviews()).toBe(1)
    expect(submitReview.mock.calls.map((call) => call[4].clientReviewId)).toEqual(['b'])
    expect(queue.getPendingReviewCount()).toBe(0)
  })

  it('lets a stored list start without the server', () => {
    const list = { seq: 1, cards: [card(7)] }
    expect(queue.canStartOfflineStudy(signedOut(), list)).toBe(true)
    expect(queue.canStartOfflineStudy(new ApiError('Forbidden', 401), list)).toBe(false)
  })
})

describe('study lists', () => {
  it('are stored as the server sent them, also after ratings', async () => {
    const cards = [card(7), card(8)]
    queue.storeStudyList(1, cards, queue.nextSeq())
    serverWorks()
    await queue.saveRating(rating())
    expect(queue.readStudyList(1)?.cards).toEqual(cards)
    expect(openIds(1)).toEqual({ next: 8, count: 1 })
  })

  it('know a rating that was saved before they were requested, not one saved after', async () => {
    serverWorks()
    queue.storeStudyList(1, [card(7), card(8)], queue.nextSeq())

    const requested = queue.nextSeq()
    await queue.saveRating(rating()) // while the list is on its way
    queue.storeStudyList(1, [card(7), card(8)], requested)
    expect(openIds(1)).toEqual({ next: 8, count: 1 })

    queue.storeStudyList(1, [card(7), card(8)], queue.nextSeq()) // due again
    expect(openIds(1)).toEqual({ next: 7, count: 2 })
  })

  it('keep a saved rating as long as another list needs it', async () => {
    serverWorks()
    vi.useFakeTimers({ now: RATED_AT, toFake: ['Date'] })
    queue.storeStudyList(1, [card(7)], queue.nextSeq())
    queue.storeStudyList('mixed:1,2', [card(7), card(9)], queue.nextSeq())
    await queue.saveRating(rating())

    vi.setSystemTime(RATED_AT + 25 * 60 * 60_000) // a day later
    queue.storeStudyList(1, [], queue.nextSeq())
    expect(openIds('mixed:1,2')).toEqual({ next: 9, count: 1 })
    queue.storeStudyList('mixed:1,2', [card(9)], queue.nextSeq())
    expect(queue.readLog()).toEqual([])
  })

  it('know a rating that waited for days and was confirmed while they were on their way', async () => {
    setLog(queued({ rating: 4 })) // days old
    serverWorks()
    const requested = queue.nextSeq() // a mixed list, slow
    await queue.flushOfflineReviews()
    queue.storeStudyList(1, [], queue.nextSeq())
    queue.storeStudyList('mixed:1,2', [card(7), card(9)], requested)
    expect(openIds('mixed:1,2')).toEqual({ next: 9, count: 1 })
  })

  it('know a rating even if another list arrived in the meantime', async () => {
    serverWorks()
    vi.useFakeTimers({ now: RATED_AT, toFake: ['Date'] })
    const requested = queue.nextSeq() // a mixed list, slow
    await queue.saveRating(rating())
    queue.storeStudyList(1, [], queue.nextSeq()) // does not need the rating
    queue.storeStudyList('mixed:1,2', [card(7), card(9)], requested)
    expect(openIds('mixed:1,2')).toEqual({ next: 9, count: 1 })
  })

  it('are not replaced by an older request that arrives late', () => {
    const early = queue.nextSeq()
    queue.storeStudyList(1, [card(8)], queue.nextSeq())
    expect(queue.storeStudyList(1, [card(7)], early)).toBe(true)
    expect(openIds(1).next).toBe(8)
  })
})

describe('two tabs', () => {
  it('never write back an old copy of the log', async () => {
    const other = await openPage()
    submitReview.mockRejectedValue(offline())
    await queue.saveRating(rating())
    await other.saveRating(rating({ cardId: 8, clientReviewId: 'other-tab-0001' }))
    await queue.saveRating(rating({ cardId: 9, clientReviewId: 'live-good-0003' }))
    expect(storedIds()).toEqual(['live-good-0001', 'other-tab-0001', 'live-good-0003'])
  })

  it('do not bring back a rating the other one discarded or saved', async () => {
    setLog(queued({ attempts: queue.MAX_SYNC_ATTEMPTS }))
    const other = await openPage()
    let answer: (reason: Error) => void = () => {}
    submitReview.mockImplementation(() => new Promise((_, reject) => (answer = reject)))
    const sending = queue.flushOfflineReviews({ force: true })
    other.discardStuckReviews()
    answer(new ApiError('Busy', 503))
    await sending
    expect(storedIds()).toEqual([])
  })

  it('number their requests and answers in one order', async () => {
    const other = await openPage()
    const numbers = [queue.nextSeq(), other.nextSeq(), other.nextSeq(), queue.nextSeq()]
    expect(numbers).toEqual([1, 2, 3, 4])
  })
})

describe('update from 0.17.0', () => {
  // Written by the code of 0.17.0
  const OLD_LOG =
    '[{"cardId":7,"rating":1,"timeTakenMs":4200,"sessionId":3,"queuedAt":1798395600000,"clientReviewId":"3f0c9a1e5b7d42c8","attempts":1},{"cardId":8,"rating":3,"timeTakenMs":2100,"sessionId":null,"queuedAt":1798395660000,"clientReviewId":"9d41e7b20c6f4a35"}]'
  const OLD_LIST =
    '{"deck_id":1,"total_cards":1,"cards":[{"id":7,"front":"Q7","back":"A7","state":"review"}]}'

  beforeEach(async () => {
    storage.data.set(LOG, OLD_LOG)
    storage.data.set('scio:offline:queue:1', OLD_LIST)
    storage.data.set('scio:lecture-draft:1', '{}')
    queue = await openPage()
  })

  it('sends the waiting ratings as they are', async () => {
    expect(queue.getPendingReviewCount()).toBe(2)
    serverWorks()
    expect(await queue.flushOfflineReviews()).toBe(2)
    expect(submitReview.mock.calls).toMatchObject([
      [7, 1, 4200, 3, { clientReviewId: '3f0c9a1e5b7d42c8', reviewedAt: '2026-12-27T18:20:00.000Z' }],
      [8, 3, 2100, undefined, { clientReviewId: '9d41e7b20c6f4a35', reviewedAt: '2026-12-27T18:21:00.000Z' }],
    ])
    expect(queue.getPendingReviewCount()).toBe(0)
  })

  it('keeps their cards away from a new list', () => {
    queue.storeStudyList(1, [card(8), card(9)], queue.nextSeq())
    expect(openIds(1)).toEqual({ next: 9, count: 1 })
  })

  it('does not use the old list copies and removes them, and nothing else', () => {
    expect(queue.readStudyList(1)).toBeNull()
    queue.removeOldListCopies()
    expect([...storage.data.keys()]).toEqual([LOG, 'scio:lecture-draft:1'])
  })
})

describe('canStartOfflineStudy', () => {
  const list = { seq: 1, cards: [card(7)] }

  it('allows a stored list to start after a network failure during session lookup', () => {
    expect(queue.canStartOfflineStudy(new TypeError('Failed to fetch'), list)).toBe(true)
  })

  it('does not hide an API error as offline mode', () => {
    expect(queue.canStartOfflineStudy(new Error('Deck not found'), list)).toBe(false)
  })

  it('requires a stored study list', () => {
    expect(queue.canStartOfflineStudy(new TypeError('Failed to fetch'), null)).toBe(false)
  })
})
