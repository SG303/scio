import { card, choose, expect, row, test, toast } from './fixtures'

test('study a deck with keyboard and buttons, resume after a reload', async ({ page }) => {
  await page.goto('/flashcards')
  await expect(row(page, 'Planets')).toContainText('Study 3')
  await row(page, 'Planets').getByRole('link', { name: 'Planets: Study 3' }).click()

  // The answer and the ratings come with "Show answer"
  await expect(card(page)).toContainText('Which planet is known as the Red Planet?')
  await expect(page.getByRole('button', { name: 'Show answer' })).toBeVisible()
  await expect(page.getByTestId('answer')).toHaveCount(0)
  await expect(page.getByRole('button', { name: 'Good' })).toHaveCount(0)
  await page.keyboard.press('3')
  await expect(page.getByText('3 left')).toBeVisible()

  await page.keyboard.press('Space')
  await expect(page.getByTestId('answer')).toHaveText('Mars')
  await expect(page.getByRole('button', { name: /^Again/ })).toContainText('10m')
  await page.keyboard.press('3')
  await expect(page.getByText('2 left')).toBeVisible()
  await expect(page.getByText('Previous card: see again in')).toBeVisible()

  await page.reload()
  await expect(page.getByRole('heading', { name: 'Continue your study session?' })).toBeVisible()
  await page.getByRole('button', { name: 'Continue Session' }).click()

  // New cards: Easy finishes at once, Again brings the card back early
  await expect(card(page)).toContainText('third planet')
  await page.getByRole('button', { name: 'Show answer' }).click()
  await page.getByRole('button', { name: /^Easy/ }).click()
  await expect(card(page)).toContainText('brightest rings')
  await page.getByRole('button', { name: 'Show answer' }).click()
  await page.getByRole('button', { name: /^Again/ }).click()
  await expect(page.getByText('Early – due again in a few minutes')).toBeVisible()
  await page.getByRole('button', { name: 'Show answer' }).click()
  await page.getByRole('button', { name: /^Easy/ }).click()

  await expect(page).toHaveURL(/\/flashcards\/session-complete\?session=\d+/)
  await expect(page.getByRole('img', { name: 'Again 1, Hard 0, Good 1, Easy 2' })).toBeVisible()
  await page.getByRole('link', { name: 'All Decks' }).click()
  await expect(row(page, 'Planets')).toContainText('5 cards')
  await expect(row(page, 'Planets')).not.toContainText('Study')
})

test('studying from the start page takes everything that is due', async ({ page }) => {
  await page.goto('/')
  await expect(page.getByRole('main')).toContainText('5due')
  await page.getByRole('link', { name: 'Study', exact: true }).click()
  await expect(page).toHaveURL('/flashcards/study?decks=1,2')
  await expect(page.getByText('5 left')).toBeVisible()

  // Tapping the question shows the answer, too
  await card(page).click()
  await expect(page.getByTestId('answer')).toBeVisible()
  // The keys work without a click first; Esc leaves
  await page.keyboard.press('4')
  await expect(page.getByText('4 left')).toBeVisible()
  await page.keyboard.press('Escape')
  await expect(page).toHaveURL('/flashcards')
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
  await dialog.getByLabel('Answer').fill('Mars, the fourth planet')
  await dialog.getByRole('button', { name: 'Save card' }).click()
  await expect(page.getByTestId('answer')).toHaveText('Mars, the fourth planet')
})

test('practice two decks together without changing the schedule', async ({ page }) => {
  await page.goto('/flashcards')
  await page.getByRole('button', { name: 'Study several together' }).click()
  await expect(page.getByRole('button', { name: 'Study 0' })).toBeDisabled()
  await page.getByRole('checkbox', { name: 'Planets' }).click()
  await page.getByRole('checkbox', { name: 'Capitals' }).click()
  await expect(page.getByRole('checkbox', { name: 'Planets' })).toBeChecked()
  await expect(page.getByRole('button', { name: 'Study 5' })).toBeEnabled()
  await page.getByRole('button', { name: 'Practice without scheduling' }).click()

  const dialog = page.getByRole('dialog', { name: 'Practice 2 decks' })
  // Jupiter was forgotten several times
  await expect(dialog.getByRole('radio', { name: 'Weak' })).toBeChecked()
  await dialog.getByRole('radio', { name: 'All' }).click()
  await dialog.getByRole('button', { name: 'Practice 7 cards' }).click()

  // Shuffled, so rate by position: the first card again, then everything good
  await page.getByRole('button', { name: 'Show answer' }).click()
  await page.getByRole('button', { name: /^Again/ }).click()
  for (let i = 0; i < 7; i++) {
    await page.getByRole('button', { name: 'Show answer' }).click()
    await page.getByRole('button', { name: /^Good/ }).click()
  }
  await expect(page.getByRole('heading', { name: 'Practice complete' })).toBeVisible()
  await expect(page.getByText('of 7 right the first time')).toBeVisible()
  await page.getByRole('button', { name: /decks/i }).click()
  await expect(row(page, 'Planets')).toContainText('Study 3')
})

test('manage a deck: cards, settings, import and export', async ({ page }) => {
  await page.goto('/flashcards/1')
  const cards = page.getByRole('main').getByRole('listitem')
  await expect(cards).toHaveCount(5)
  await page.getByRole('button', { name: '1 difficult' }).click()
  await expect(cards).toHaveCount(1)
  await expect(cards).toContainText('Difficult, forgotten 5 times')
  await page.getByRole('button', { name: '5 cards' }).click()

  await page.getByRole('button', { name: 'Add new card' }).click()
  const add = page.getByRole('dialog', { name: 'Add new card' })
  await add.getByLabel('Question').fill('Which planet is the smallest?')
  await add.getByLabel('Answer').fill('Mercury')
  await add.getByRole('button', { name: 'Save' }).click()
  await expect(add).toBeHidden()

  // A tap on a card opens it
  const added = cards.filter({ hasText: 'Which planet is the smallest?' })
  await added.click()
  const edit = page.getByRole('dialog', { name: 'Edit card' })
  await edit.getByLabel('Answer').fill('Mercury (rocky)')
  await edit.getByRole('button', { name: 'Save' }).click()
  await expect(added).toContainText('Mercury (rocky)')
  await added.click()
  await edit.getByRole('button', { name: 'Delete' }).click()
  await page.getByRole('dialog', { name: 'Delete this card?' }).getByRole('button', { name: 'Delete' }).click()
  await expect(added).toHaveCount(0)

  const more = page.getByRole('button', { name: 'More deck actions' })
  await more.click()
  await page.getByRole('menuitem', { name: 'Edit deck' }).click()
  const settings = page.getByRole('dialog', { name: 'Edit deck' })
  await settings.getByLabel('Title').fill('Planets and moons')
  await settings.getByLabel('New cards per day').fill('1')
  await choose(page, settings.getByLabel('Order of new cards'), 'Random')
  await settings.getByRole('button', { name: 'Save' }).click()
  await expect(page.getByRole('heading', { level: 1, name: 'Planets and moons' })).toBeVisible()
  // One due review and one new card
  await expect(page.getByRole('link', { name: 'Study 2' })).toBeVisible()

  await more.click()
  await page.getByRole('menuitem', { name: 'Import CSV' }).click()
  const importDialog = page.getByRole('dialog')
  await importDialog.locator('input[type=file]').setInputFiles('e2e/files/cards.csv')
  await importDialog.getByRole('button', { name: 'Import', exact: true }).click()
  await expect(toast(page)).toHaveText('Imported 2 cards')
  await expect(cards.filter({ hasText: 'What is a light-year?' })).toBeVisible()

  await more.click()
  const download = page.waitForEvent('download')
  await page.getByRole('menuitem', { name: 'Export CSV' }).click()
  expect((await download).suggestedFilename()).toContain('.csv')
})

test('assign a deck to a subject and delete a deck', async ({ page }) => {
  await page.goto('/flashcards')
  await row(page, 'Rivers').getByRole('link').click()
  const more = page.getByRole('button', { name: 'More deck actions' })
  await more.click()
  await page.getByRole('menuitem', { name: 'Assign subject' }).click()
  const dialog = page.getByRole('dialog')
  await choose(page, dialog.getByRole('combobox'), 'World Geography')
  await dialog.getByRole('button', { name: 'Save' }).click()
  await expect(page.getByRole('main')).toContainText('World Geography')

  await more.click()
  await page.getByRole('menuitem', { name: 'Delete deck' }).click()
  await page.getByRole('dialog', { name: 'Delete “Rivers”?' }).getByRole('button', { name: 'Delete deck' }).click()
  await expect(page).toHaveURL('/flashcards')
  await expect(row(page, 'Capitals')).toBeVisible()
  await expect(page.getByText('Rivers', { exact: true })).toHaveCount(0)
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
