import type { Page } from '@playwright/test'
import { expect, lectureSaved, row, rowAction, test, toast, write } from './fixtures'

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

  await expect(row(page, 'Lecture 11 Mar 2026')).toContainText('edited')
  await rowAction(page, 'Lecture 11 Mar 2026', 'Delete')
  await page.getByRole('dialog', { name: 'Delete “Lecture 11 Mar 2026”?' }).getByRole('button', { name: 'Delete' }).click()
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

test.describe('text typed right before', () => {
  // The editor reports changes 200 ms late. With the clock stopped that report
  // never comes, so these tests only pass if Scio asks the editor itself.
  const typeAndStopClock = async (page: Page) => {
    await page.goto('/subjects/1')
    await page.getByRole('button', { name: 'The inner planets', exact: true }).click()
    const dock = page.getByRole('dialog', { name: 'Lecture notes' })
    await dock.getByText('for distances.').click()
    await page.keyboard.press('End')
    await page.clock.pauseAt('2026-03-11T11:00:00Z')
    await page.keyboard.type(' Last words.')
    await expect(dock).toContainText('Last words.')
    return dock
  }
  const savedNotes = async (page: Page) => (await (await page.request.get('/api/lectures/1')).json()).content

  test('closing is saved', async ({ page }) => {
    const dock = await typeAndStopClock(page)
    await dock.getByRole('button', { name: 'Close editor' }).click()
    await expect(dock).toHaveCount(0)
    expect(await savedNotes(page)).toContain('for distances. Last words.')
  })

  test('typing on while closing is saved', async ({ page }) => {
    const dock = await typeAndStopClock(page)
    // The first save takes a moment; the user keeps typing meanwhile
    let release = () => {}
    const held = new Promise<void>((resolve) => (release = resolve))
    await page.route('**/api/lectures/1', async (route) => {
      await held
      await route.continue()
    })
    const saving = page.waitForRequest((request) => request.method() === 'PATCH')
    await page.keyboard.press('Control+s')
    await saving
    await page.keyboard.type(' And more.')
    await dock.getByRole('button', { name: 'Close editor' }).click()
    release()
    await expect(dock).toHaveCount(0)
    expect(await savedNotes(page)).toContain('Last words. And more.')
  })

  test('opening another lecture is saved', async ({ page }) => {
    await write(page, 'post', '/subjects/1/lectures', { data: { title: 'Second lecture' } })
    const dock = await typeAndStopClock(page)
    await dock.getByRole('button', { name: 'Minimize editor' }).click()
    await page.getByRole('button', { name: 'Second lecture', exact: true }).click()
    await page.clock.resume() // loading the other lecture needs timers
    await expect(dock.getByLabel('Lecture title')).toHaveValue('Second lecture')
    expect(await savedNotes(page)).toContain('for distances. Last words.')
  })

  test('formatting is sent to the server first', async ({ page }) => {
    let atFormatting = ''
    await page.route('**/api/lectures/1/format', async (route) => {
      atFormatting = await savedNotes(page)
      const lecture = await (await page.request.get('/api/lectures/1')).json()
      await route.fulfill({ json: { ...lecture, original_content: lecture.content } })
    })
    const dock = await typeAndStopClock(page)
    await dock.getByRole('button', { name: 'Finish lecture' }).click()
    await expect(dock.getByRole('heading', { name: 'Review the formatting' })).toBeVisible()
    expect(atFormatting).toContain('for distances. Last words.')

    // Back in the editor, a comparison shows the newest text as well
    await dock.getByRole('button', { name: 'Keep formatted' }).click()
    await dock.getByText('Last words.').click()
    await page.keyboard.press('End')
    await page.keyboard.type(' Newest.')
    await dock.getByRole('button', { name: 'More note actions' }).click()
    await page.getByRole('menuitem', { name: 'Compare with the text before formatting' }).click()
    await expect(dock.getByRole('insertion')).toContainText('Newest.')
  })

  test('reloading the page is kept on the device', async ({ page }) => {
    await typeAndStopClock(page)
    await page.reload()
    await page.clock.resume()
    await page.getByRole('button', { name: 'The inner planets', exact: true }).click()
    await expect(page.getByRole('dialog', { name: 'Lecture notes' })).toContainText('Last words.')
  })
})

// Not even asked for: a refused request would be an error in the console
test('pictures on other websites are not loaded and appear as links', async ({ page }) => {
  const content = 'Look:\n\n![Moon](https://example.com/moon.png)\n\nIn a ![line](https://example.com/moon.png) too.'
  await write(page, 'patch', '/lectures/1', { data: { content } })
  await page.goto('/subjects/1')
  await page.getByRole('button', { name: 'The inner planets', exact: true }).click()
  const editor = page.locator('.ProseMirror')
  await expect(editor).toContainText('too.')
  await expect(page.getByText('Pictures on other websites are not loaded')).toBeVisible()
  await expect(page.getByRole('link', { name: 'https://example.com/moon.png' })).toHaveAttribute('target', '_blank')
  for (const image of await editor.locator('img').all()) await expect(image).toHaveAttribute('src', /^data:/)

  // The note itself keeps the address
  await editor.getByText('Look:').click()
  const saved = lectureSaved(page)
  await page.keyboard.type('And ')
  await saved
  const lecture = await (await page.request.get('/api/lectures/1')).json()
  expect(lecture.content.match(/https:\/\/example\.com\/moon\.png/g)).toHaveLength(2)
})

test.describe('after an update', () => {
  test.use({ allowedErrors: [/Failed to load resource|MarkdownEditor|default/] })

  test('an open page that misses the old editor loads the new version', async ({ page }) => {
    await page.goto('/subjects/1')
    let missing = true
    await page.route(/\/assets\/MarkdownEditor/, (route) =>
      missing ? route.fulfill({ status: 404 }) : route.continue()
    )
    const reloaded = page.waitForEvent('load')
    await page.getByRole('button', { name: 'The inner planets' }).first().click()
    await reloaded
    missing = false
    await page.getByRole('button', { name: 'The inner planets' }).first().click()
    await expect(page.locator('.ProseMirror')).toContainText('for distances.')
  })
})
