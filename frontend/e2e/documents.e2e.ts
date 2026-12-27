import { choose, expect, row, rowAction, test, toast } from './fixtures'

test('add documents as text and as a file, open a book, delete', async ({ page }) => {
  await page.goto('/subjects')
  await page.getByRole('link', { name: 'All documents' }).click()

  await page.getByRole('button', { name: 'Add Document' }).click()
  const dialog = page.getByRole('dialog', { name: 'Add Document' })
  await dialog.getByLabel('Title').fill('Moon notes')
  await choose(page, dialog.getByLabel('Document Type'), 'Example Questions')
  await dialog.getByLabel('Content').fill('The Moon orbits the Earth.')
  await dialog.getByRole('button', { name: 'Add Document' }).click()
  await expect(dialog).toBeHidden()
  await expect(row(page, 'Moon notes')).toContainText('Added Mar 11, 2026')

  await page.getByRole('button', { name: 'Add Document' }).click()
  await dialog.getByRole('button', { name: 'Upload File' }).click()
  await dialog.getByLabel('Title').fill('Comets')
  await dialog.locator('input[type=file]').setInputFiles('e2e/files/comets.md')
  await dialog.getByRole('button', { name: 'Upload' }).last().click()
  await expect(row(page, 'Comets')).toContainText('comets.md')

  const chapters = page.getByRole('button', { name: '2 chapters' })
  await expect(page.getByRole('heading', { name: 'Galaxies' })).toHaveCount(0)
  await chapters.click()
  await expect(chapters).toHaveAttribute('aria-expanded', 'true')
  await expect(page.getByRole('heading', { name: 'Galaxies' })).toBeVisible()

  await rowAction(page, 'Moon notes', 'Delete')
  await page.getByRole('dialog', { name: 'Delete Document' }).getByRole('button', { name: 'Delete' }).click()
  await expect(toast(page)).toHaveText('Document deleted')
  await expect(page.getByText('Moon notes')).toHaveCount(0)
})
