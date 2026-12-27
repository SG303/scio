import { expect, lectureSaved, row, rowAction, test, toast } from './fixtures'

test('open a lecture, edit it, keep it open while browsing', async ({ page }) => {
  await page.goto('/subjects/1')
  await page.getByRole('button', { name: 'The inner planets', exact: true }).click()

  const dock = page.getByRole('dialog', { name: 'Lecture notes' })
  const editor = dock.locator('.ProseMirror')
  await expect(editor.getByRole('heading', { name: 'In order' })).toBeVisible()
  await expect(editor.locator('strong', { hasText: 'rocky' })).toBeVisible()
  await expect(editor.getByRole('table')).toContainText('Mars')

  // Write at the end: a heading from the slash menu, then bold text
  await editor.getByText('for distances.').click()
  await page.keyboard.press('Control+End')
  await page.keyboard.press('Enter')
  await page.keyboard.type('/')
  await page.locator('.milkdown-slash-menu').getByText('Heading 2').click()
  await page.keyboard.type('Outer planets')
  await page.keyboard.press('Enter')
  const saved = lectureSaved(page)
  await page.keyboard.type('Jupiter is **huge** today')
  await expect(editor.getByRole('heading', { name: 'Outer planets' })).toBeVisible()
  await expect(editor.locator('strong', { hasText: 'huge' })).toBeVisible()
  await saved
  await expect(dock.getByRole('status')).toHaveText('Saved')

  // Minimized, the notes stay open on other pages
  await dock.getByRole('button', { name: 'Minimize editor' }).click()
  await page.getByRole('navigation', { name: 'Main' }).getByRole('link', { name: 'Tests' }).click()
  await expect(page.getByRole('heading', { level: 1, name: 'Tests' })).toBeVisible()
  await page.getByRole('button', { name: 'Open notes: The inner planets' }).click()
  await expect(editor.getByRole('heading', { name: 'Outer planets' })).toBeVisible()

  // The title saves on closing; the server has everything as Markdown
  await dock.getByLabel('Lecture title').fill('All planets')
  await dock.getByRole('button', { name: 'Close editor' }).click()
  await expect(dock).toHaveCount(0)
  const lecture = await (await page.request.get('/api/lectures/1')).json()
  expect(lecture.title).toBe('All planets')
  expect(lecture.content).toContain('## Outer planets\n\nJupiter is **huge** today')
  expect(lecture.content).toMatch(/\| Mars +\| 2 +\|/)
})

test('create a lecture with an image and delete it', async ({ page }) => {
  await page.goto('/subjects/2')
  await page.getByRole('button', { name: 'New lecture' }).click()
  const dock = page.getByRole('dialog', { name: 'Lecture notes' })
  await expect(dock.getByLabel('Lecture title')).toHaveValue('Lecture 11 Mar 2026')

  const editor = dock.locator('.ProseMirror')
  await editor.click()
  await page.keyboard.type('/image')
  await page.locator('.milkdown-slash-menu').getByText('Image', { exact: true }).click()
  const saved = lectureSaved(page)
  await dock.locator('.milkdown-image-block input[type=file]').setInputFiles('public/favicon.png')
  await expect(dock.locator('.milkdown-image-block img').first()).toHaveAttribute(
    'src',
    /^\/api\/lectures\/2\/images\/.+\.png$/
  )
  await saved
  await expect(dock.getByRole('status')).toHaveText('Saved')
  await dock.getByRole('button', { name: 'Close editor' }).click()

  await expect(row(page, 'Lecture 11 Mar 2026')).toContainText('Edited')
  await rowAction(page, 'Lecture 11 Mar 2026', 'Delete')
  await page.getByRole('dialog', { name: 'Delete Lecture' }).getByRole('button', { name: 'Delete' }).click()
  await expect(page.getByText('No lectures yet.')).toBeVisible()
})

test.describe('without a connection to the server', () => {
  test.use({ allowedErrors: [/ERR_FAILED/] })

  test('unsaved notes are kept on the device and restored', async ({ page }) => {
    await page.goto('/subjects/1')
    await page.route('**/api/lectures/1', (route) =>
      route.request().method() === 'PATCH' ? route.abort() : route.continue()
    )
    const open = page.getByRole('button', { name: 'The inner planets', exact: true })
    await open.click()
    const dock = page.getByRole('dialog', { name: 'Lecture notes' })
    await dock.getByText('for distances.').click()
    await page.keyboard.press('End')
    await page.keyboard.type(' Offline note.')
    await expect(dock.getByRole('status')).toHaveText('Offline. Kept on this device')
    await dock.getByRole('button', { name: 'Close editor' }).click()
    await expect(toast(page)).toContainText('Notes could not be saved to the server.')

    await page.unroute('**/api/lectures/1')
    await open.click()
    await expect(dock).toContainText('Offline note.')
    await expect(dock.getByRole('status')).toHaveText('Saved')
  })
})
