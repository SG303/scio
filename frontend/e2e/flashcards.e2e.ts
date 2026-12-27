import type { Page } from '@playwright/test'
import { choose, expect, row, rowAction, test, toast } from './fixtures'

test('study a deck with keyboard and buttons, resume after a reload', async ({ page }) => {
  await page.goto('/flashcards')
  await expect(row(page, 'Planets')).toContainText('3 due')
  await row(page, 'Planets').getByRole('link', { name: 'Study', exact: true }).click()

  // Before the flip, answer and ratings are out of reach (also for Tab)
  const card = page.getByRole('button', { name: 'Show answer' })
  await expect(card).toContainText('Which planet is known as the Red Planet?')
  await expect(page.getByRole('button', { name: 'Good' })).toHaveCount(0)
  await card.focus()
  await page.keyboard.press('Tab')
  await expect(page.locator('button:focus', { hasText: /Explain|Edit card|Again|Hard|Good|Easy/ })).toHaveCount(0)
  await page.keyboard.press('3')
  await expect(page.getByText('3 left')).toBeVisible()

  await page.keyboard.press('Space')
  await expect(page.getByRole('button', { name: 'Hide answer' })).toContainText('Mars')
  await expect(page.getByRole('button', { name: /^Again/ })).toContainText('10m')
  await page.keyboard.press('3')
  await expect(page.getByText('1 reviewed · 2 left')).toBeVisible()

  await page.reload()
  await expect(page.getByRole('heading', { name: 'Continue your study session?' })).toBeVisible()
  await page.getByRole('button', { name: 'Continue Session' }).click()

  // New cards: Easy finishes at once, Again brings the card back early
  await expect(page.getByRole('button', { name: 'Show answer' })).toContainText('third planet')
  await page.getByRole('button', { name: 'Show answer' }).click()
  await page.getByRole('button', { name: /^Easy/ }).click()
  await expect(page.getByRole('button', { name: 'Show answer' })).toContainText('brightest rings')
  await page.getByRole('button', { name: 'Show answer' }).click()
  await page.getByRole('button', { name: /^Again/ }).click()
  await expect(page.getByText('Early – due again in a few minutes')).toBeVisible()
  await page.getByRole('button', { name: 'Show answer' }).click()
  await page.getByRole('button', { name: /^Easy/ }).click()

  await expect(page).toHaveURL(/\/flashcards\/session-complete\?session=\d+/)
  await expect(page.getByRole('img', { name: 'Again 1, Hard 0, Good 1, Easy 2' })).toBeVisible()
  await page.getByRole('link', { name: 'All Decks' }).click()
  await expect(row(page, 'Planets')).toContainText('All caught up')
  await expect(row(page, 'Planets').getByRole('button', { name: 'Study', exact: true })).toBeDisabled()
})

test('explanation panel and editing a card while studying', async ({ page }) => {
  await page.goto('/flashcards/1/study')
  await page.getByRole('button', { name: 'Show answer' }).click()
  await page.getByRole('button', { name: 'Explain' }).click()
  const panel = page.getByRole('complementary', { name: 'AI explanation' })
  await expect(panel).toContainText('Iron oxide in the soil of Mars')
  await page.keyboard.press('Escape')
  await expect(page.getByRole('button', { name: 'Explain' })).toHaveAttribute('aria-pressed', 'false')

  await page.getByRole('button', { name: 'Edit card' }).click()
  const dialog = page.getByRole('dialog', { name: 'Edit card' })
  await dialog.getByLabel('Back').fill('Mars, the fourth planet')
  await dialog.getByRole('button', { name: 'Save card' }).click()
  await expect(page.getByRole('button', { name: 'Hide answer' })).toContainText('Mars, the fourth planet')
})

test('practice two decks together without changing the schedule', async ({ page }) => {
  await page.goto('/flashcards')
  await page.getByRole('checkbox', { name: 'Study or practice Planets' }).check()
  await expect(page.getByRole('button', { name: 'Tick one more deck' })).toBeDisabled()
  await page.getByRole('checkbox', { name: 'Study or practice Capitals' }).check()
  await expect(page.getByRole('button', { name: 'Study 2 decks together (5)' })).toBeEnabled()
  await page.getByRole('button', { name: 'Practice together' }).click()

  const dialog = page.getByRole('dialog', { name: 'Practice 2 decks' })
  // Jupiter was forgotten four times
  await expect(dialog.getByRole('radio', { name: 'Weak' })).toBeChecked()
  await dialog.getByRole('radio', { name: 'All' }).click()
  await dialog.getByRole('button', { name: 'Start practice (7 cards)' }).click()

  // Shuffled, so rate by position: the first card again, then everything good
  await page.getByRole('button', { name: 'Show answer' }).click()
  await page.getByRole('button', { name: /^Again/ }).click()
  for (let i = 0; i < 7; i++) {
    await page.getByRole('button', { name: 'Show answer' }).click()
    await page.getByRole('button', { name: /^Good/ }).click()
  }
  await expect(page.getByRole('heading', { name: 'Practice complete' })).toBeVisible()
  await expect(page.getByText('of 7 cards right the first time')).toBeVisible()
  await page.getByRole('button', { name: /decks/i }).click()
  await expect(row(page, 'Planets')).toContainText('3 due')
})

test('manage a deck: cards, settings, import and export', async ({ page }) => {
  await page.goto('/flashcards/1')

  await page.getByRole('radio', { name: 'Needs attention' }).click()
  await expect(page.getByRole('button', { name: 'Card actions' })).toHaveCount(1)
  await page.getByRole('radio', { name: 'All' }).click()

  await page.getByRole('button', { name: 'Add Card' }).click()
  const add = page.getByRole('dialog', { name: 'Add New Card' })
  await add.getByLabel('Front').fill('Which planet is the smallest?')
  await add.getByLabel('Back').fill('Mercury')
  await add.getByRole('button', { name: 'Add Card' }).click()
  await expect(add).toBeHidden()

  const card = row(page, 'Which planet is the smallest?')
  await card.getByRole('button', { name: 'Card actions' }).click()
  await page.getByRole('menuitem', { name: 'Edit' }).click()
  const edit = page.getByRole('dialog', { name: 'Edit Card' })
  await edit.getByLabel('Back').fill('Mercury (rocky)')
  await edit.getByRole('button', { name: 'Save Changes' }).click()
  await expect(card).toContainText('Mercury (rocky)')
  await card.getByRole('button', { name: 'Card actions' }).click()
  await page.getByRole('menuitem', { name: 'Delete' }).click()
  await page.getByRole('dialog', { name: 'Delete Card' }).getByRole('button', { name: 'Delete' }).click()
  await expect(card).toHaveCount(0)

  const more = page.getByRole('button', { name: 'More deck actions' })
  await more.click()
  await page.getByRole('menuitem', { name: 'Edit Deck' }).click()
  const settings = page.getByRole('dialog', { name: 'Edit Deck' })
  await settings.getByLabel('Title').fill('Planets and moons')
  await settings.getByLabel('New cards per day').fill('1')
  await choose(page, settings.getByLabel('Order of new cards'), 'Random')
  await settings.getByRole('button', { name: 'Save Changes' }).click()
  await expect(page.getByRole('heading', { level: 1, name: 'Planets and moons' })).toBeVisible()
  // One due review and one new card
  await expect(page.getByRole('link', { name: 'Study (2)' })).toBeVisible()

  await more.click()
  await page.getByRole('menuitem', { name: 'Import CSV' }).click()
  const importDialog = page.getByRole('dialog')
  await importDialog.locator('input[type=file]').setInputFiles('e2e/files/cards.csv')
  await importDialog.getByRole('button', { name: 'Import' }).click()
  await expect(toast(page)).toHaveText('Imported 2 cards')
  await expect(row(page, 'What is a light-year?')).toBeVisible()

  await more.click()
  const download = page.waitForEvent('download')
  await page.getByRole('menuitem', { name: 'Export CSV' }).click()
  expect((await download).suggestedFilename()).toContain('.csv')
})

test('assign a deck to a subject and delete a deck', async ({ page }) => {
  await page.goto('/flashcards')
  await rowAction(page, 'Rivers', 'Assign subject')
  const dialog = page.getByRole('dialog')
  await choose(page, dialog.getByRole('combobox'), 'World Geography')
  await dialog.getByRole('button', { name: /Save|Assign/ }).click()
  await expect(row(page, 'Rivers')).toContainText('World Geography')

  await rowAction(page, 'Rivers', 'Delete')
  await page.getByRole('dialog', { name: 'Delete Deck' }).getByRole('button', { name: 'Delete' }).click()
  await expect(page.getByText('Rivers', { exact: true })).toHaveCount(0)
})

test.describe('without a connection to the server', () => {
  test.use({ allowedErrors: [/ERR_FAILED/] })

  const answer = async (page: Page, question: string, rating: RegExp) => {
    const card = page.getByRole('button', { name: 'Show answer' })
    await expect(card).toContainText(question)
    await card.click()
    await page.getByRole('button', { name: rating }).click()
  }
  const reviewCounts = async (page: Page) => {
    const { per_deck } = await (await page.request.get('/api/flashcards/analytics')).json()
    return per_deck.find((deck: { deck_id: number }) => deck.deck_id === 1).review_count as number
  }

  test('rated cards do not come back after a reload and count once', async ({ page }) => {
    const before = await reviewCounts(page)
    await page.goto('/flashcards/1/study')
    // One rating reaches the server, the next one stays on the device
    await answer(page, 'Red Planet', /^Good/)
    await expect(page.getByText('1 reviewed · 2 left')).toBeVisible()
    await page.route('**/api/**', (route) => route.abort())
    await answer(page, 'third planet', /^Easy/)
    await expect(page.getByText('2 reviewed · 1 left')).toBeVisible()

    await page.reload()
    await expect(page.getByText('0 reviewed · 1 left')).toBeVisible()
    // A card that is still being learned does come back
    await answer(page, 'brightest rings', /^Again/)
    await expect(page.getByText('1 reviewed · 1 left')).toBeVisible()
    await page.reload()
    await answer(page, 'brightest rings', /^Easy/)
    await expect(page.getByText('Session complete')).toBeVisible()

    await page.goto('/flashcards/1/study')
    await expect(page.getByText('All caught up')).toBeVisible()

    await page.unroute('**/api/**')
    await page.goto('/flashcards')
    await expect(row(page, 'Planets')).toContainText('All caught up')
    expect(await reviewCounts(page)).toBe(before + 4)
  })

  test('back online, waiting ratings are sent before the cards are loaded', async ({ page }) => {
    await page.goto('/flashcards/1/study')
    await answer(page, 'Red Planet', /^Good/)
    await expect(page.getByText('1 reviewed · 2 left')).toBeVisible()
    await page.route('**/api/**', (route) => route.abort())
    await answer(page, 'third planet', /^Easy/)
    await expect(page.getByText('2 reviewed · 1 left')).toBeVisible()
    await page.unroute('**/api/**')

    // A slow connection for ratings
    await page.route('**/review*', async (route) => {
      await new Promise((resolve) => setTimeout(resolve, 1500))
      await route.continue()
    })
    await page.reload()
    await page.getByRole('button', { name: 'Continue Session' }).click()
    await expect(page.getByRole('button', { name: 'Show answer' })).toContainText('brightest rings')
    await expect(page.getByText('0 reviewed · 1 left')).toBeVisible()
  })
})

test('a resumed session can be finished when the device clock is behind', async ({ page }) => {
  const session = await (await page.request.post('/api/flashcards/sessions', { data: { deck_id: 1 } })).json()
  await page.request.post(`/api/flashcards/cards/1/review?session_id=${session.id}`, { data: { rating: 3 } })
  await page.clock.setSystemTime('2026-03-11T09:50:00Z')
  await page.goto('/flashcards/1/study')
  await page.getByRole('button', { name: 'Continue Session' }).click()
  await expect(page.getByText('2 left')).toBeVisible()
  await page.getByRole('button', { name: 'Exit session' }).click()
  await expect(page).toHaveURL('/flashcards/1')
  // Closed for good: the next visit starts fresh
  await page.goto('/flashcards/1/study')
  await expect(page.getByRole('button', { name: 'Show answer' })).toBeVisible()
})

test.describe('ratings that wait on this device', () => {
  test.use({ allowedErrors: [/status of 500|ERR_FAILED/] })

  /** Puts ratings into the offline queue, as a session without a connection leaves them. */
  const leaveWaiting = (page: Page, cards: { cardId: number; attempts?: number; sessionId?: number }[]) =>
    page.addInitScript((entries) => {
      if (sessionStorage.getItem('seeded')) return
      sessionStorage.setItem('seeded', 'yes')
      localStorage.setItem('scio:offline:reviews', JSON.stringify(entries))
    }, cards.map((card) => ({
      rating: 3,
      timeTakenMs: 1000,
      queuedAt: Date.parse('2026-03-11T09:59:00Z') + card.cardId,
      clientReviewId: `waiting-card-${card.cardId}`,
      ...card,
    })))
  const waitingTitle = (page: Page) => page.getByRole('heading', { name: 'Ratings still to be saved' })

  test('stuck ratings are not "all caught up": sync them from there', async ({ page }) => {
    // Both due cards of the deck, after five failed attempts
    await leaveWaiting(page, [{ cardId: 6, attempts: 5 }, { cardId: 7, attempts: 5 }])
    await page.goto('/flashcards/2/study')
    await expect(waitingTitle(page)).toBeVisible()
    await expect(page.getByText('All caught up')).toHaveCount(0)
    await expect(page.getByText('2 ratings could not be saved to the server after several tries.')).toBeVisible()
    await page.getByRole('button', { name: 'Try again' }).click()
    await expect(page.getByText('All caught up')).toBeVisible()
  })

  test('discarded ratings bring their cards back', async ({ page }) => {
    await leaveWaiting(page, [{ cardId: 6, attempts: 5 }, { cardId: 7, attempts: 5 }])
    await page.goto('/flashcards/2/study')
    await page.getByRole('button', { name: 'Discard…' }).click()
    await page.getByRole('button', { name: 'Discard', exact: true }).click()
    await expect(page.getByRole('button', { name: 'Show answer' })).toContainText('capital of Norway')
  })

  test('a session stays open until its waiting rating is saved in it', async ({ page }) => {
    const session = await (await page.request.post('/api/flashcards/sessions', { data: { deck_id: 2 } })).json()
    await page.request.post(`/api/flashcards/cards/6/review?session_id=${session.id}`, { data: { rating: 3 } })
    await leaveWaiting(page, [{ cardId: 7, sessionId: session.id }])
    // The server has a problem for a moment
    await page.route('**/review?*', (route) => route.fulfill({ status: 500, json: { detail: 'Busy' } }))

    await page.goto('/flashcards/2/study')
    await page.getByRole('button', { name: 'Continue Session' }).click()
    await expect(waitingTitle(page)).toBeVisible()
    const stored = async () => (await page.request.get(`/api/flashcards/sessions/${session.id}`)).json()
    expect((await stored()).completed_at).toBeNull()

    await page.unroute('**/review?*')
    await page.getByRole('button', { name: 'Sync now' }).click()
    await page.getByRole('button', { name: 'Continue Session' }).click()
    await expect(page.getByText('All caught up')).toBeVisible()
    await expect.poll(async () => (await stored()).cards_reviewed).toBe(2)
  })

  test('the last card does not finish a session while ratings wait', async ({ page }) => {
    await leaveWaiting(page, [{ cardId: 6, attempts: 5 }])
    await page.goto('/flashcards/2/study')
    await expect(page.getByRole('button', { name: 'Show answer' })).toContainText('capital of Kenya')
    await page.getByRole('button', { name: 'Show answer' }).click()
    await page.getByRole('button', { name: /^Easy/ }).click()
    await expect(waitingTitle(page)).toBeVisible()
  })

  test('a server that never answers does not block studying', async ({ page }) => {
    await leaveWaiting(page, [{ cardId: 1 }])
    const sent: string[] = []
    await page.route('**/review*', (route) => {
      sent.push(route.request().postDataJSON().client_review_id) // and no answer
    })
    await page.goto('/flashcards/1/study')
    const card = page.getByRole('button', { name: 'Show answer' })
    await expect(card).toContainText('third planet', { timeout: 10_000 })
    await card.click()
    await page.getByRole('button', { name: /^Easy/ }).click()
    await expect(page.getByText('1 reviewed · 1 left')).toBeVisible({ timeout: 10_000 })
    // One request at a time, and the new rating waits behind the old one
    expect(sent).toEqual(['waiting-card-1'])
    const queue = await page.evaluate(() => JSON.parse(localStorage.getItem('scio:offline:reviews')!))
    expect(queue.map((entry: { cardId: number }) => entry.cardId)).toEqual([1, 4])
  })

  test('an old copy on the device leaves out cards with a waiting rating', async ({ page }) => {
    await page.goto('/flashcards/1/study')
    await expect(page.getByText('3 left')).toBeVisible()
    // As the version before left it: a rating, but the card still in the copy
    await page.route('**/api/**', (route) => route.abort())
    await leaveWaiting(page, [{ cardId: 1 }])
    await page.reload()
    await expect(page.getByText('0 reviewed · 2 left')).toBeVisible()
    await expect(page.getByRole('button', { name: 'Show answer' })).toContainText('third planet')
  })

  test('a card in a learning step stays in the session while its rating is stuck', async ({ page }) => {
    await page.goto('/flashcards/2/study')
    await expect(page.getByText('2 left')).toBeVisible()
    await page.route('**/api/**', (route) => route.abort())
    await page.getByRole('button', { name: 'Show answer' }).click()
    await page.getByRole('button', { name: /^Again/ }).click()
    await expect(page.getByText('1 reviewed · 2 left')).toBeVisible()
    await page.unroute('**/api/**')
    await page.route('**/review*', (route) => route.fulfill({ status: 500, json: { detail: 'Busy' } }))
    await page.reload()
    await expect(page.getByText('0 reviewed · 2 left')).toBeVisible()
  })
})
