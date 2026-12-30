import { choose, expect, row, test, toast } from './fixtures'

test('create, edit and delete a subject', async ({ page }) => {
  await page.goto('/subjects')
  await page.getByRole('button', { name: 'New subject' }).click()

  const dialog = page.getByRole('dialog', { name: 'Create new subject' })
  await expect(dialog.getByRole('button', { name: 'Continue' })).toBeDisabled()
  await dialog.getByLabel('Subject name').fill('Music Theory')
  await dialog.getByLabel('Description').fill('Scales and chords')
  await dialog.getByRole('button', { name: 'Continue' }).click()

  await dialog.getByRole('checkbox', { name: 'Planets study guide' }).click()
  await dialog.getByRole('button', { name: 'Continue' }).click()

  await dialog.getByRole('radio', { name: 'Beta Small' }).click()
  await choose(page, dialog.getByLabel('Language'), 'German')
  await expect(dialog.locator('dl')).toHaveText(
    'NameMusic TheoryDocuments1Default modelBeta SmallLanguageGerman'
  )
  await dialog.getByRole('button', { name: 'Create subject' }).click()
  await expect(dialog).toBeHidden()
  const link = (name: string) => page.getByRole('main').getByRole('link', { name })
  await expect(link('Music Theory')).toContainText('0 decks, 0 tests')

  // The stored values come back in the edit dialog
  await link('Music Theory').click()
  const more = page.getByRole('button', { name: 'More subject actions' })
  await more.click()
  await page.getByRole('menuitem', { name: 'Edit subject' }).click()
  const edit = page.getByRole('dialog', { name: 'Edit subject' })
  await expect(edit.getByLabel('Description')).toHaveValue('Scales and chords')
  await edit.getByLabel('Subject name').fill('Harmony')
  await edit.getByRole('button', { name: 'Continue' }).click()
  await expect(edit.getByRole('checkbox', { name: 'Planets study guide' })).toBeChecked()
  await edit.getByRole('button', { name: 'Continue' }).click()
  await expect(edit.getByLabel('Language')).toHaveText('German')
  await edit.getByRole('button', { name: 'Save' }).click()
  await expect(edit).toBeHidden()
  const title = page.getByRole('heading', { level: 1, name: 'Harmony' })
  await expect(title).toBeVisible()
  await expect(page.getByText('Scales and chords')).toBeVisible()

  await page.reload()
  await more.click()
  await page.getByRole('menuitem', { name: 'Delete subject' }).click()
  const confirm = page.getByRole('dialog', { name: 'Delete “Harmony”?' })
  await confirm.getByRole('button', { name: 'Cancel' }).click()
  await expect(title).toBeVisible()
  await more.click()
  await page.getByRole('menuitem', { name: 'Delete subject' }).click()
  await confirm.getByRole('button', { name: 'Delete subject' }).click()
  await expect(page).toHaveURL('/subjects')
  await expect(link('Basic Astronomy')).toBeVisible()
  await expect(link('Harmony')).toHaveCount(0)
})

test.describe('refused by the server', () => {
  test.use({ allowedErrors: [/status of 409/] })

  test('a subject with lectures cannot be deleted: a toast says so and goes away', async ({ page }) => {
    await page.goto('/subjects/1')
    await page.getByRole('button', { name: 'More subject actions' }).click()
    await page.getByRole('menuitem', { name: 'Delete subject' }).click()
    const confirm = page.getByRole('dialog', { name: 'Delete “Basic Astronomy”?' })
    await confirm.getByRole('button', { name: 'Delete subject' }).click()

    await expect(toast(page)).toContainText('lecture')
    await expect(toast(page)).toHaveCount(0, { timeout: 10_000 })
    await confirm.getByRole('button', { name: 'Cancel' }).click()
    await expect(page.getByRole('heading', { level: 1, name: 'Basic Astronomy' })).toBeVisible()
  })
})

test('a subject studies all of its decks', async ({ page }) => {
  await page.goto('/subjects/1')
  await expect(page.getByRole('main')).toContainText('on average')
  await page.getByRole('link', { name: 'Study 3', exact: true }).click()
  await expect(page).toHaveURL('/flashcards/1/study')
})

test('a test counts as taken once it is finished', async ({ page }) => {
  await page.goto('/subjects/1')
  await expect(row(page, 'Planets check')).toContainText('3 questions, 1 taken, best 67%')
  await expect(row(page, 'Solar system basics')).toContainText('3 questions')
  await expect(row(page, 'Solar system basics')).not.toContainText('taken')
})
