import { choose, expect, row, rowAction, test, toast } from './fixtures'

test('models: switch off, add, choose the default', async ({ page }) => {
  await page.goto('/settings')
  await page.getByRole('switch', { name: 'Disable Gamma' }).click()
  await expect(page.getByText('2 of 3 enabled')).toBeVisible()

  await page.getByRole('button', { name: 'Add Model' }).click()
  const dialog = page.getByRole('dialog', { name: 'Add AI Model' })
  await dialog.getByLabel('Display Name').fill('Delta')
  await dialog.getByLabel('Model ID').fill('example/delta')
  await dialog.getByRole('button', { name: 'Add Model' }).click()
  await expect(dialog).toBeHidden()

  const defaultModel = page.getByLabel('Default model')
  await defaultModel.click()
  await expect(page.getByRole('option', { name: 'Gamma' })).toHaveCount(0)
  await page.getByRole('option', { name: 'Delta' }).click()
  await expect(toast(page)).toHaveText('Settings saved.')
  await page.reload()
  await expect(defaultModel).toHaveText('Delta')
  await expect(page.getByRole('switch', { name: 'Enable Gamma' })).toBeVisible()
})

test('templates: create, delete and use one', async ({ page }) => {
  await page.goto('/settings')
  await page.getByRole('link', { name: 'Test templates' }).click()
  await page.getByRole('button', { name: 'New Template' }).click()
  const dialog = page.getByRole('dialog')
  await dialog.getByRole('button', { name: 'Continue' }).click()
  await dialog.getByLabel('Template Name / Topic').fill('Final exam')
  await choose(page, dialog.getByRole('combobox').first(), '20 questions')
  await dialog.getByRole('radio', { name: 'Alpha Large' }).click()
  await dialog.getByRole('button', { name: 'Continue' }).click()
  await dialog.getByRole('button', { name: 'Create Template' }).click()
  await expect(dialog).toBeHidden()

  await rowAction(page, 'Final exam', 'Delete')
  await page.getByRole('dialog', { name: 'Delete Template' }).getByRole('button', { name: 'Delete' }).click()
  await expect(page.getByText('Final exam')).toHaveCount(0)
  await row(page, 'Quick quiz').getByRole('button', { name: 'Use Template' }).click()
  await expect(page).toHaveURL(/\/create\?template=\d+/)
  await expect(page.getByLabel('Start from template (optional)')).toHaveText('Quick quiz')
})

test('providers: nothing connected, no key shown', async ({ page }) => {
  await page.goto('/settings/providers')
  for (const provider of ['OpenRouter', 'Claude subscription', 'ChatGPT subscription']) {
    await expect(page.getByRole('heading', { name: provider })).toBeVisible()
  }
  await expect(page.getByText('Not connected')).toHaveCount(3)
})
