import type { Page } from '@playwright/test'
import { card, expect, row, test, toast } from './fixtures'

// Deck 1 (Planets) has three open cards: 1 "Red Planet", 4 "third planet" and
// 5 "brightest rings". Deck 2 (Capitals) has two: 6 "Norway" and 7 "Kenya".

const LOG = 'scio:offline:reviews'

/** Rates the card on screen after checking that it is the expected one. */
async function rate(page: Page, question: string, rating: 'Again' | 'Good' | 'Easy') {
  await expect(card(page)).toContainText(question)
  await card(page).click()
  await page.getByRole('button', { name: new RegExp(`^${rating}`) }).click()
}
/** So many ratings given and so many cards left. */
async function progress(page: Page, reviewed: number, left: number) {
  await expect(page.getByText(`${left} left`, { exact: true })).toBeVisible()
  const percent = String(Math.round((100 * reviewed) / (reviewed + left)))
  await expect(page.getByRole('progressbar')).toHaveAttribute('aria-valuenow', percent)
}
const serverDown = (page: Page) => page.route('**/api/**', (route) => route.abort())
const serverBack = (page: Page) => page.unroute('**/api/**')
const notSaved = (page: Page) => page.getByRole('heading', { name: 'Ratings still to be saved' })

/** Ratings of a deck on the server. */
async function stored(page: Page, deck = 1) {
  const { per_deck } = await (await page.request.get('/api/flashcards/analytics')).json()
  return per_deck.find((entry: { deck_id: number }) => entry.deck_id === deck).review_count as number
}
const session = async (page: Page, id: number) =>
  (await page.request.get(`/api/flashcards/sessions/${id}`)).json()

/** Opens a deck and returns the id of the session it starts. */
async function openDeck(page: Page, deck: number) {
  const started = page.waitForResponse(
    (response) => response.url().endsWith('/api/flashcards/sessions') && response.request().method() === 'POST'
  )
  await page.goto(`/flashcards/${deck}/study`)
  return (await (await started).json()).id as number
}

/** Ratings that wait on this device since an earlier visit. */
const leaveWaiting = (page: Page, cards: { cardId: number; rating?: number; attempts?: number; queuedAt?: number }[]) =>
  page.addInitScript(
    ([key, entries]) => {
      if (sessionStorage.getItem('seeded')) return
      sessionStorage.setItem('seeded', 'yes')
      localStorage.setItem(key, entries)
    },
    [
      LOG,
      JSON.stringify(
        cards.map((card) => ({
          rating: 3,
          timeTakenMs: 1000,
          sessionId: null,
          queuedAt: Date.parse('2026-03-11T09:59:00Z') + card.cardId,
          clientReviewId: `waiting-card-${card.cardId}`,
          ...card,
        }))
      ),
    ]
  )

test.describe('the server is unreachable', () => {
  test.use({ allowedErrors: [/ERR_FAILED|status of (500|404)/] })

  test('rated cards stay away after a reload and count once', async ({ page }) => {
    const before = await stored(page)
    await openDeck(page, 1)
    await rate(page, 'Red Planet', 'Good')
    await progress(page, 1, 2)
    await serverDown(page)
    await rate(page, 'third planet', 'Easy')
    await progress(page, 2, 1)

    await page.reload()
    await progress(page, 0, 1)
    await rate(page, 'brightest rings', 'Easy')
    await expect(notSaved(page)).toBeVisible()

    await serverBack(page)
    await page.getByRole('button', { name: 'Sync now' }).click()
    await expect(page.getByRole('heading', { name: 'Session complete' })).toBeVisible()
    expect(await stored(page)).toBe(before + 3)
  })

  test('back online, a rating that is still being sent keeps its card away', async ({ page }) => {
    await openDeck(page, 1)
    await rate(page, 'Red Planet', 'Good')
    await progress(page, 1, 2)
    await serverDown(page)
    await rate(page, 'third planet', 'Easy')
    await progress(page, 2, 1)
    await serverBack(page)

    // The rating reaches the server only after the cards are on screen
    let send = () => {}
    const held = new Promise<void>((resolve) => (send = resolve))
    await page.route('**/review*', async (route) => {
      await held
      await route.continue()
    })
    await page.reload()
    await page.getByRole('button', { name: 'Continue Session' }).click()
    await expect(card(page)).toContainText('brightest rings')
    await progress(page, 0, 1)
    send()
  })

  test('leaving while a rating waits keeps the session open', async ({ page }) => {
    const id = await openDeck(page, 1)
    await rate(page, 'Red Planet', 'Good')
    await progress(page, 1, 2)
    await page.route('**/review*', (route) => route.abort())
    await rate(page, 'third planet', 'Easy')
    await progress(page, 2, 1)
    await page.getByRole('button', { name: 'Exit session' }).click()
    await expect(page).toHaveURL('/flashcards/1')
    expect((await session(page, id)).completed_at).toBeNull()

    await page.unroute('**/review*')
    await page.goto('/flashcards/1/study')
    await page.getByRole('button', { name: 'Continue Session' }).click()
    await rate(page, 'brightest rings', 'Easy')
    await expect(page.getByRole('heading', { name: 'Session complete' })).toBeVisible()
    expect(await session(page, id)).toMatchObject({ cards_reviewed: 3, cards_good: 1, cards_easy: 2 })
  })

  test('a card rated Again comes back after a reload', async ({ page }) => {
    await openDeck(page, 2)
    await expect(card(page)).toBeVisible()
    await serverDown(page)
    await rate(page, 'Norway', 'Again')
    await progress(page, 1, 2)
    await page.reload()
    await progress(page, 0, 2)
    await rate(page, 'Kenya', 'Easy')
    await expect(page.getByText('Early – due again in a few minutes')).toBeVisible()
    await rate(page, 'Norway', 'Easy')
    await expect(notSaved(page)).toBeVisible()
  })

  test('all cards rated, reloaded twice: not caught up, the session stays open', async ({ page }) => {
    const id = await openDeck(page, 2)
    await expect(card(page)).toBeVisible()
    await serverDown(page)
    await rate(page, 'Norway', 'Good')
    await progress(page, 1, 1)
    await rate(page, 'Kenya', 'Easy')
    for (let i = 0; i < 2; i++) {
      await expect(notSaved(page)).toBeVisible()
      await expect(page.getByText('2 ratings saved on this device, waiting to sync.')).toBeVisible()
      await page.reload()
    }
    await expect(notSaved(page)).toBeVisible()
    expect((await session(page, id)).completed_at).toBeNull()
  })

  test('a server error does not block the card, the rating waits', async ({ page }) => {
    const before = await stored(page)
    await openDeck(page, 1)
    await expect(card(page)).toBeVisible()
    await page.route('**/review*', (route) => route.fulfill({ status: 500, json: { detail: 'Busy' } }))
    await rate(page, 'Red Planet', 'Good')
    await progress(page, 1, 2)
    await expect(page.getByText('1 rating saved on this device, waiting to sync.')).toBeVisible()
    await page.unroute('**/review*')
    await rate(page, 'third planet', 'Easy')
    await progress(page, 2, 1)
    await expect(page.getByText('waiting to sync.')).toHaveCount(0)
    expect(await stored(page)).toBe(before + 2)
  })

  /** What the browser does when the user comes back to the tab. */
  const focusTab = async (page: Page) => {
    await page.evaluate(() => window.dispatchEvent(new Event('visibilitychange')))
    await page.clock.fastForward(5000) // time for retries
  }

  test('coming back to the tab after an offline start does not interrupt studying', async ({ page }) => {
    await openDeck(page, 1)
    await expect(card(page)).toBeVisible()
    await serverDown(page)
    await page.reload()
    await rate(page, 'Red Planet', 'Good')
    await progress(page, 1, 2)
    await serverBack(page)
    await focusTab(page)
    await rate(page, 'third planet', 'Easy')
    await progress(page, 2, 1)
    await rate(page, 'brightest rings', 'Easy')
    await expect(page.getByRole('heading', { name: 'Session complete' })).toBeVisible()
  })

  test('coming back to the tab during a server problem does not interrupt studying', async ({ page }) => {
    await openDeck(page, 1)
    await expect(card(page)).toBeVisible()
    await page.route('**/incomplete-session*', (route) => route.fulfill({ status: 500, json: { detail: 'Busy' } }))
    await focusTab(page)
    await rate(page, 'Red Planet', 'Good')
    await focusTab(page)
    await rate(page, 'third planet', 'Easy')
    await rate(page, 'brightest rings', 'Easy')
    await expect(page.getByRole('heading', { name: 'Session complete' })).toBeVisible()
  })

  test('a failed Exit while the next card slides in leaves that card usable', async ({ page }) => {
    await openDeck(page, 1)
    await expect(card(page)).toBeVisible()
    let refuse = () => {}
    const held = new Promise<void>((resolve) => (refuse = resolve))
    await page.route('**/complete', async (route) => {
      await held
      await route.fulfill({ status: 500, json: { detail: 'Busy' } })
    })
    await card(page).click()
    await page.clock.pauseAt('2026-03-11T10:10:00Z') // the card stays in motion
    const saved = page.waitForResponse((response) => response.url().includes('/review'))
    await page.getByRole('button', { name: /^Good/ }).click()
    await (await saved).finished()
    const leaving = page.waitForRequest('**/complete')
    await page.getByRole('button', { name: 'Exit session' }).click()
    await leaving
    await page.clock.runFor(1000)
    refuse()
    await page.clock.resume()
    await expect(page.getByRole('alert')).toContainText('Could not save your session')
    await rate(page, 'third planet', 'Easy')
    await progress(page, 2, 1)
  })

  test('a request without an answer is given up, then the rating can be sent', async ({ page }) => {
    const before = await stored(page)
    await openDeck(page, 1)
    await expect(card(page)).toBeVisible()
    const ids: string[] = []
    page.on('request', (request) => {
      if (request.url().includes('/review')) ids.push(request.postDataJSON().client_review_id)
    })
    await page.route('**/review*', () => {}) // never answered
    await rate(page, 'Red Planet', 'Good')
    await progress(page, 1, 2)
    await page.unroute('**/review*')
    await page.clock.fastForward(15_000)
    await page.getByRole('button', { name: 'Sync now' }).click()
    await expect(page.getByText('waiting to sync.')).toHaveCount(0)
    expect(await stored(page)).toBe(before + 1)
    expect(new Set(ids).size).toBe(1)
  })

  test('a rating refused after studying went on is reported', async ({ page }) => {
    await openDeck(page, 1)
    await expect(card(page)).toBeVisible()
    let refuse = () => {}
    const held = new Promise<void>((resolve) => (refuse = resolve))
    await page.route('**/review*', async (route) => {
      await held
      await route.fulfill({ status: 404, json: { detail: 'Card not found' } })
    })
    await rate(page, 'Red Planet', 'Good')
    await progress(page, 1, 2)
    refuse()
    await expect(toast(page)).toContainText('A rating could not be saved')
  })

  test('a rating refused right after leaving is reported', async ({ page }) => {
    await openDeck(page, 1)
    await expect(card(page)).toBeVisible()
    let refuse = () => {}
    const held = new Promise<void>((resolve) => (refuse = resolve))
    await page.route('**/review*', async (route) => {
      await held
      await route.fulfill({ status: 404, json: { detail: 'Card not found' } })
    })
    await rate(page, 'Red Planet', 'Good')
    await page.getByRole('button', { name: 'Exit session' }).click()
    await expect(page).toHaveURL('/flashcards/1')
    refuse()
    await expect(toast(page)).toHaveText('A rating could not be saved. Its card keeps its old schedule.')
  })

  test('a rating refused while its card is on screen is reported there only', async ({ page }) => {
    await openDeck(page, 1)
    await page.route('**/review*', (route) => route.fulfill({ status: 404, json: { detail: 'Card not found' } }))
    await rate(page, 'Red Planet', 'Good')
    await expect(page.getByRole('alert')).toContainText('Save failed')
    await expect(toast(page)).toHaveCount(0)
  })

  test.describe('the server never answers when the session ends', () => {
    // The page notes this in the console, the user sees nothing of it
    test.use({ allowedErrors: [/Failed to complete (session|old session)/] })

    /** The answer is lost; `reached` says whether the server did it anyway. */
    const loseAnswer = async (page: Page, reached: boolean) => {
      const asked = page.waitForRequest('**/complete')
      await page.route('**/complete', async (route) => {
        if (reached) await route.fetch()
      })
      return async () => {
        await asked
        await page.clock.fastForward(15_000)
      }
    }

    test('the last card still leads to the summary', async ({ page }) => {
      const id = await openDeck(page, 2)
      const giveUp = await loseAnswer(page, true)
      await rate(page, 'Norway', 'Good')
      await rate(page, 'Kenya', 'Easy')
      await expect.poll(async () => (await session(page, id)).completed_at).not.toBeNull()
      await giveUp()
      await expect(page.getByRole('heading', { name: 'Session complete' })).toBeVisible()
      await expect(page.getByRole('img', { name: 'Again 0, Hard 0, Good 1, Easy 1' })).toBeVisible()
      await expect(page.getByRole('alert')).toHaveCount(0)
      // Over for good, it is not offered again
      await page.goto('/flashcards/2/study')
      await expect(page.getByText('All caught up')).toBeVisible()
    })

    for (const reached of [true, false]) {
      test(`Exit leaves (the server ${reached ? 'ended' : 'did not end'} the session)`, async ({ page }) => {
        await openDeck(page, 1)
        await rate(page, 'Red Planet', 'Good')
        await progress(page, 1, 2)
        const giveUp = await loseAnswer(page, reached)
        await page.getByRole('button', { name: 'Exit session' }).click()
        await giveUp()
        await expect(page).toHaveURL('/flashcards/1')
        await expect(page.getByRole('alert')).toHaveCount(0)
        await page.goto('/flashcards/1/study')
        if (!reached) await page.getByRole('button', { name: 'Continue Session' }).click()
        await expect(card(page)).toContainText('third planet')
      })
    }

    test('Start Fresh starts a new session', async ({ page }) => {
      await openDeck(page, 1)
      await rate(page, 'Red Planet', 'Good')
      await progress(page, 1, 2)
      await page.reload()
      const giveUp = await loseAnswer(page, true)
      await page.getByRole('button', { name: 'Start Fresh' }).click()
      await giveUp()
      await expect(card(page)).toContainText('third planet')
    })
  })

  test('another rating for the same card does not count twice while the first is on its way', async ({ page }) => {
    await page.addInitScript(() => {
      Storage.prototype.setItem = () => {
        throw new DOMException('full', 'QuotaExceededError')
      }
    })
    const before = await stored(page)
    await openDeck(page, 1)
    let send = () => {}
    const held = new Promise<void>((resolve) => (send = resolve))
    await page.route('**/review*', async (route) => {
      await held
      await route.continue()
    })
    await rate(page, 'Red Planet', 'Good')
    await expect(page.getByRole('alert')).toContainText('Your rating was not saved')
    send()
    await expect.poll(() => stored(page)).toBe(before + 1)
    await page.getByRole('button', { name: /^Easy/ }).click()
    await progress(page, 1, 2)
    expect(await stored(page)).toBe(before + 1)
    // The first one counts, and the summary says so
    await rate(page, 'third planet', 'Easy')
    await rate(page, 'brightest rings', 'Easy')
    await expect(page.getByRole('img', { name: 'Again 0, Hard 0, Good 1, Easy 2' })).toBeVisible()
  })

  test('a rating the browser cannot store is not shown as saved', async ({ page }) => {
    await page.addInitScript(() => {
      Storage.prototype.setItem = () => {
        throw new DOMException('full', 'QuotaExceededError')
      }
    })
    await openDeck(page, 1)
    // With the server, studying works as usual
    await rate(page, 'Red Planet', 'Good')
    await progress(page, 1, 2)
    await serverDown(page)
    await rate(page, 'third planet', 'Easy')
    await expect(page.getByRole('alert')).toContainText('Your rating was not saved')
    await progress(page, 1, 2)
    await serverBack(page)
    await page.getByRole('button', { name: 'Try again' }).click()
    await progress(page, 2, 1)
  })
})

test.describe('ratings wait on this device', () => {
  test('one that is saved while the cards load keeps its card away', async ({ page }) => {
    await leaveWaiting(page, [{ cardId: 1 }])
    const before = await stored(page)
    // The server answers the list first, then saves the rating; the list
    // arrives last and does not know about it
    let listed = () => {}
    const listAnswered = new Promise<void>((resolve) => (listed = resolve))
    await page.route('**/review*', async (route) => {
      await listAnswered
      await route.continue()
    })
    await page.route('**/decks/1/study*', async (route) => {
      const response = await route.fetch()
      const saved = page.waitForResponse((r) => r.url().includes('/review'))
      listed()
      await (await saved).finished()
      await expect.poll(() => stored(page)).toBe(before + 1)
      await route.fulfill({ response })
    })
    await page.goto('/flashcards/1/study')
    await expect(card(page)).toContainText('third planet')
    await progress(page, 0, 2)
  })

  test('discarding one brings its card back into the running session', async ({ page }) => {
    await leaveWaiting(page, [{ cardId: 1, attempts: 5 }])
    await openDeck(page, 1)
    await expect(card(page)).toContainText('third planet')
    await progress(page, 0, 2)
    await page.getByRole('button', { name: 'Discard …' }).click()
    await page.getByRole('button', { name: 'Discard', exact: true }).click()
    await progress(page, 0, 3)
    await rate(page, 'third planet', 'Easy')
    await rate(page, 'Red Planet', 'Good')
    await rate(page, 'brightest rings', 'Easy')
    await expect(page.getByRole('heading', { name: 'Session complete' })).toBeVisible()
  })

  test('discarding the last ones opens their cards again', async ({ page }) => {
    await leaveWaiting(page, [{ cardId: 6, attempts: 5 }, { cardId: 7, rating: 4, attempts: 5 }])
    const id = await openDeck(page, 2)
    await expect(notSaved(page)).toBeVisible()
    await page.getByRole('button', { name: 'Discard …' }).click()
    await page.getByRole('button', { name: 'Discard', exact: true }).click()
    await rate(page, 'Norway', 'Good')
    await rate(page, 'Kenya', 'Easy')
    await expect(page.getByRole('heading', { name: 'Session complete' })).toBeVisible()
    expect(await session(page, id)).toMatchObject({ cards_reviewed: 2 })
  })

  test('a server that never answers does not block studying', async ({ page }) => {
    await leaveWaiting(page, [{ cardId: 1 }])
    const sent: string[] = []
    await page.route('**/review*', (route) => {
      sent.push(route.request().postDataJSON().client_review_id) // and no answer
    })
    await page.goto('/flashcards/1/study')
    await rate(page, 'third planet', 'Easy')
    await progress(page, 1, 1)
    await rate(page, 'brightest rings', 'Easy')
    await expect(notSaved(page)).toBeVisible()
    // Only one request at a time, and in the order of the ratings
    expect(sent).toEqual(['waiting-card-1'])
    const waiting = await page.evaluate((key) => JSON.parse(localStorage.getItem(key)!), LOG)
    expect(waiting.map((entry: { cardId: number }) => entry.cardId)).toEqual([1, 4, 5])
  })

  test('one from the study day before counts for that day', async ({ page }) => {
    const perDay = async () => {
      const { reviews_per_day } = await (await page.request.get('/api/flashcards/analytics')).json()
      return Object.fromEntries(reviews_per_day.map((day: { date: string; reviews: number }) => [day.date, day.reviews]))
    }
    const before = await perDay()
    // Rated at 03:50, before the study day changes at 04:00
    await leaveWaiting(page, [{ cardId: 4, queuedAt: Date.parse('2026-03-11T03:50:00Z') }])
    await page.goto('/flashcards')
    await expect.poll(perDay).toEqual({ ...before, '2026-03-10': before['2026-03-10'] + 1 })
  })
})

test.describe('flight mode', () => {
  test.use({ allowedErrors: [/ERR_INTERNET_DISCONNECTED|ERR_FAILED/], serviceWorkers: 'allow' })

  test('a rating is kept over a reload and sent later', async ({ page, context }) => {
    const before = await stored(page)
    await page.goto('/flashcards')
    await page.evaluate(() => navigator.serviceWorker.ready.then(() => undefined))
    await openDeck(page, 1)
    await expect(card(page)).toBeVisible()
    await context.setOffline(true)
    await rate(page, 'Red Planet', 'Good')
    await progress(page, 1, 2)
    await page.reload()
    await progress(page, 0, 2)
    await context.setOffline(false)
    await expect.poll(() => stored(page)).toBe(before + 1)
  })

  test('a deck opened before opens from inside the app', async ({ page, context }) => {
    await openDeck(page, 1)
    await expect(card(page)).toBeVisible()
    await page.getByRole('button', { name: 'Exit session' }).click()
    const study = page.getByRole('link', { name: 'Study 3' })
    await expect(study).toBeVisible()
    await context.setOffline(true)
    await study.click()
    await expect(card(page)).toContainText('Red Planet')
  })

  test('the start page studies only a mix that is on the device', async ({ page, context }) => {
    const study = page.getByRole('link', { name: 'Study', exact: true })
    await page.goto('/')
    await expect(study).toHaveAttribute('href', '/flashcards/study?decks=1,2')
    await context.setOffline(true)
    await expect(study).toHaveAttribute('href', '/flashcards')

    await context.setOffline(false)
    await study.click()
    await expect(card(page)).toBeVisible()
    await page.keyboard.press('Escape')
    await page.getByRole('navigation', { name: 'Main' }).getByRole('link', { name: 'Dashboard' }).click()
    await context.setOffline(true)
    await expect(study).toHaveAttribute('href', '/flashcards/study?decks=1,2')
    await study.click()
    await expect(card(page)).toBeVisible()
  })

  test('Exit leaves the session', async ({ page, context }) => {
    await openDeck(page, 1)
    await expect(card(page)).toBeVisible()
    await context.setOffline(true)
    await page.getByRole('button', { name: 'Exit session' }).click()
    await expect(page).toHaveURL('/flashcards/1')
  })
})

test.describe('several decks', () => {
  test.use({ allowedErrors: [/ERR_FAILED/] })

  test('two decks share the ratings: a card rated in one is not offered in the other', async ({ page }) => {
    await page.goto('/flashcards')
    await expect(row(page, 'Planets')).toContainText('Study 3')
    await openDeck(page, 1)
    await expect(card(page)).toBeVisible()
    await page.goto('/flashcards/study?decks=1,2')
    await rate(page, 'Red Planet', 'Good')
    await progress(page, 1, 4)
    await serverDown(page)
    await page.goto('/flashcards/1/study')
    await expect(card(page)).toContainText('third planet')
    await progress(page, 0, 2)
  })
})
