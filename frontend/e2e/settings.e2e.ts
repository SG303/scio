import { choose, expect, row, rowAction, test, toast } from './fixtures'

test.use({ allowedErrors: [/status of (401|404)/] })

test('models: switch off, add, choose the default', async ({ page }) => {
  await page.goto('/settings')
  const rows = page.getByRole('main').getByRole('link')
  await expect(rows.filter({ hasText: 'AI models' })).toHaveText(/3 on, default: Alpha Large/)
  await rows.filter({ hasText: 'AI models' }).click()
  await page.getByRole('switch', { name: 'Disable Gamma' }).click()
  await expect(page.getByText('2 of 3 enabled')).toBeVisible()

  await page.getByRole('button', { name: 'Add model' }).click()
  const dialog = page.getByRole('dialog', { name: 'Add AI model' })
  await dialog.getByLabel('Display name').fill('Delta')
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

  // Deleting asks first, in the look of Scio
  await rowAction(page, 'Beta Small', 'Delete')
  await page.getByRole('dialog', { name: 'Delete “Beta Small”?' }).getByRole('button', { name: 'Cancel' }).click()
  await expect(page.getByRole('switch', { name: 'Disable Beta Small' })).toBeVisible()
})

test('backup: the last one shows, and one right now', async ({ page }) => {
  await page.goto('/settings')
  const row = page.getByRole('main').getByRole('link', { name: 'Backup' })
  await row.click()
  await expect(page).toHaveURL('/settings/backup')
  await page.getByRole('button', { name: 'Back up now' }).click()
  await expect(toast(page)).toHaveText('Backup created')
  await expect(row).toContainText('fine')

  await page.route('**/api/settings/backups', (route) =>
    route.fulfill({
      json: { backups: [], last_failure: { failed_at: '2026-03-11T09:00:00+00:00', reason: 'The disk is full' } },
    })
  )
  await page.reload()
  await expect(row).toContainText('Failed')
  await expect(page.getByRole('alert')).toContainText('The disk is full')
})

test('language: chosen per device, German from the server for an older installation', async ({ page }) => {
  const html = page.locator('html')
  await page.goto('/settings/language')
  await expect(html).toHaveAttribute('lang', 'en')
  await page.getByRole('button', { name: 'Deutsch' }).click()
  await expect(page.getByRole('heading', { level: 1, name: 'Einstellungen' })).toBeVisible()
  await expect(html).toHaveAttribute('lang', 'de')
  await page.reload()
  await expect(page.getByRole('heading', { level: 1, name: 'Einstellungen' })).toBeVisible()

  // Errors of the server too
  const session = await (await page.request.get('/api/auth/session')).json()
  await page.request.post('/api/auth/login', { data: { username: 'x', password: 'y' }, headers: { origin: new URL(page.url()).origin } })
  await page.goto('/flashcards/999')
  await expect(page.getByRole('heading', { name: 'Stapel nicht gefunden' })).toBeVisible()

  // Another device: the server names the language, a choice of its own wins
  await page.route('**/api/auth/session', (route) =>
    route.fulfill({ json: { ...session, default_language: 'de' } })
  )
  await page.evaluate(() => localStorage.clear())
  await page.goto('/')
  await expect(page.getByRole('link', { name: 'Lernen', exact: true })).toBeVisible()
  await page.evaluate(() => localStorage.setItem('scio-language', 'en'))
  await page.reload()
  await expect(page.getByRole('link', { name: 'Study', exact: true })).toBeVisible()
})

test('changing the language keeps what is open, down to the last word', async ({ page }) => {
  await page.goto('/subjects/1')
  await page.getByRole('button', { name: 'The inner planets', exact: true }).click()
  const editor = page.locator('.ProseMirror')
  await expect(editor).toContainText('for distances.')
  await page.getByRole('button', { name: 'Minimize editor' }).click()
  await page.getByRole('link', { name: 'Settings' }).click()
  await page.getByRole('link', { name: 'Language' }).click()
  const german = page.getByRole('button', { name: 'Deutsch' })
  await expect(german).toBeVisible()
  await page.getByRole('button', { name: 'Open notes: The inner planets' }).click()
  await editor.getByText('for distances.').click()
  await page.keyboard.press('End')
  // The editor reports changes 200 ms late; with the clock stopped it has not
  // done so when the language changes behind the note
  await page.clock.pauseAt('2026-03-11T11:00:00Z')
  await page.keyboard.type(' Last words.')
  await german.dispatchEvent('click')
  await expect(page.getByRole('button', { name: 'Notiz ins Reine' })).toBeVisible()
  await expect(editor).toContainText('for distances. Last words.')

  await page.clock.resume()
  const onServer = async () => (await (await page.request.get('/api/lectures/1')).json()).content
  await expect.poll(onServer).toContain('for distances. Last words.')

  // Every part of the page has the new texts, also the ones that stayed
  await page.getByRole('button', { name: 'Verkleinern' }).click()
  await expect(page.getByRole('button', { name: 'Notiz öffnen: The inner planets' })).toBeVisible()
  await expect(page.getByRole('navigation', { name: 'Hauptnavigation' })).toContainText('Fächer')
  await expect(page.getByRole('heading', { level: 1, name: 'Einstellungen' })).toBeVisible()
  await expect(german).toHaveAttribute('aria-pressed', 'true')
})

test('a language that the server names late waits for the next start', async ({ page }) => {
  const session = await (await page.request.get('/api/auth/session')).json()
  let answer = () => {}
  const held = new Promise<void>((resolve) => (answer = resolve))
  await page.route('**/api/auth/session', async (route) => {
    await held
    await route.fulfill({ json: { ...session, default_language: 'de' } })
  })
  // Scio opens without the answer, in the language of the browser
  await page.goto('/flashcards/1')
  await page.getByRole('button', { name: 'Add new card' }).click()
  await page.getByLabel('Question').fill('Half a question')
  answer()
  await expect.poll(() => page.evaluate(() => localStorage.getItem('scio-language'))).toBe('de')

  await expect(page.getByRole('dialog', { name: 'Add new card' })).toBeVisible()
  await expect(page.getByLabel('Question')).toHaveValue('Half a question')
  await expect(page.locator('html')).toHaveAttribute('lang', 'en')
  await page.reload()
  await expect(page.getByRole('button', { name: 'Neue Karte' })).toBeVisible()
})

test('templates: create, delete and use one', async ({ page }) => {
  await page.goto('/settings')
  await page.getByRole('link', { name: 'Test templates' }).click()
  await page.getByRole('button', { name: 'New template' }).click()
  const dialog = page.getByRole('dialog')
  await dialog.getByRole('button', { name: 'Continue' }).click()
  await dialog.getByLabel('Template name / topic').fill('Final exam')
  await choose(page, dialog.getByRole('combobox').first(), '20 questions')
  await dialog.getByRole('radio', { name: 'Alpha Large' }).click()
  await dialog.getByRole('button', { name: 'Continue' }).click()
  await dialog.getByRole('button', { name: 'Create template' }).click()
  await expect(dialog).toBeHidden()

  await rowAction(page, 'Final exam', 'Delete')
  await page.getByRole('dialog', { name: 'Delete “Final exam”?' }).getByRole('button', { name: 'Delete' }).click()
  await expect(page.getByText('Final exam')).toHaveCount(0)
  await row(page, 'Quick quiz').getByRole('button', { name: 'Use template' }).click()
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
