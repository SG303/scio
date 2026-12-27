import { choose, expect, row, rowAction, test, toast } from './fixtures'

test('create, edit and delete a subject', async ({ page }) => {
  await page.goto('/subjects')
  await page.getByRole('button', { name: 'New Subject' }).click()

  const dialog = page.getByRole('dialog', { name: 'Create New Subject' })
  await expect(dialog.getByRole('button', { name: 'Continue' })).toBeDisabled()
  await dialog.getByLabel('Subject Name').fill('Music Theory')
  await dialog.getByLabel('Description').fill('Scales and chords')
  await dialog.getByRole('button', { name: 'Continue' }).click()

  await dialog.getByRole('checkbox', { name: 'Planets study guide' }).click()
  await dialog.getByRole('button', { name: 'Continue' }).click()

  await dialog.getByRole('radio', { name: 'Beta Small' }).click()
  await choose(page, dialog.getByLabel('Language'), 'German')
  await expect(dialog.locator('dl')).toHaveText(
    'NameMusic TheoryDocuments1 selectedDefault modelBeta SmallLanguageGerman'
  )
  await dialog.getByRole('button', { name: 'Create Subject' }).click()
  await expect(dialog).toBeHidden()
  await expect(row(page, 'Music Theory')).toContainText('0 tests · 0 decks · Beta Small · Scales and chords')

  // The stored values come back in the edit dialog
  await rowAction(page, 'Music Theory', 'Edit')
  const edit = page.getByRole('dialog', { name: 'Edit Subject' })
  await expect(edit.getByLabel('Description')).toHaveValue('Scales and chords')
  await edit.getByLabel('Subject Name').fill('Harmony')
  await edit.getByRole('button', { name: 'Continue' }).click()
  await expect(edit.getByRole('checkbox', { name: 'Planets study guide' })).toBeChecked()
  await edit.getByRole('button', { name: 'Continue' }).click()
  await expect(edit.getByLabel('Language')).toHaveText('German')
  await edit.getByRole('button', { name: 'Save Changes' }).click()
  await expect(edit).toBeHidden()
  await expect(row(page, 'Harmony')).toBeVisible()

  await page.reload()
  await expect(row(page, 'Harmony')).toBeVisible()
  await rowAction(page, 'Harmony', 'Delete')
  const confirm = page.getByRole('dialog', { name: 'Delete Subject' })
  await confirm.getByRole('button', { name: 'Cancel' }).click()
  await expect(row(page, 'Harmony')).toBeVisible()
  await rowAction(page, 'Harmony', 'Delete')
  await confirm.getByRole('button', { name: 'Delete' }).click()
  await expect(confirm).toBeHidden()
  await expect(page.getByText('Harmony')).toHaveCount(0)
})

test.describe('refused by the server', () => {
  test.use({ allowedErrors: [/status of 409/] })

  test('a subject with lectures cannot be deleted: a toast says so and goes away', async ({ page }) => {
    await page.goto('/subjects')
    await rowAction(page, 'Basic Astronomy', 'Delete')
    const confirm = page.getByRole('dialog', { name: 'Delete Subject' })
    await confirm.getByRole('button', { name: 'Delete' }).click()

    await expect(toast(page)).toContainText('lecture')
    await expect(toast(page)).toHaveCount(0, { timeout: 10_000 })
    await confirm.getByRole('button', { name: 'Cancel' }).click()
    await expect(row(page, 'Basic Astronomy')).toBeVisible()
  })
})

test('a test counts as taken once it is finished', async ({ page }) => {
  await page.goto('/subjects/1')
  await expect(row(page, 'Planets check')).toContainText('3 questions · 1 taken · Best 67%')
  await expect(row(page, 'Solar system basics')).toContainText('3 questions')
  await expect(row(page, 'Solar system basics')).not.toContainText('taken')
})
