import type { Locator } from '@playwright/test'
import { choose, expect, rowAction, test, toast } from './fixtures'

test('menus and dialogs work with the keyboard and give the focus back', async ({ page }) => {
  await page.goto('/')
  const trigger = page.getByRole('button', { name: 'Create new' })
  await trigger.focus()
  await page.keyboard.press('Enter')
  await expect(page.getByRole('menuitem', { name: 'New practice test' })).toBeFocused()
  await page.keyboard.press('Escape')
  await expect(page.getByRole('menu')).toHaveCount(0)
  await expect(trigger).toBeFocused()

  await page.keyboard.press('Enter')
  await expect(page.getByRole('menuitem', { name: 'New practice test' })).toBeFocused()
  await page.keyboard.press('ArrowDown')
  await expect(page.getByRole('menuitem', { name: 'New flashcard deck' })).toBeFocused()
  await page.keyboard.press('Enter')
  await expect(page).toHaveURL('/flashcards/create')

  await page.goto('/subjects')
  const newSubject = page.getByRole('button', { name: 'New subject' })
  await newSubject.click()
  const dialog = page.getByRole('dialog')
  await expect(dialog.getByLabel('Subject name')).toBeFocused()
  // Tab stays inside the dialog
  for (let i = 0; i < 6; i++) {
    await page.keyboard.press('Tab')
    await expect(dialog.locator(':focus')).toHaveCount(1)
  }
  await page.keyboard.press('Escape')
  await expect(dialog).toHaveCount(0)
})

test('the theme follows the system until it is switched, and is remembered', async ({ page }) => {
  const light = 'rgb(240, 240, 237)'
  const dark = 'rgb(25, 26, 24)'
  const body = page.locator('body')
  const barColor = page.locator('meta[name="theme-color"]')
  const choice = (name: string) =>
    page.getByRole('group', { name: 'Appearance' }).getByRole('button', { name })

  await page.emulateMedia({ colorScheme: 'dark' })
  await page.goto('/settings/appearance')
  await expect(body).toHaveCSS('background-color', dark)
  await expect(choice('System')).toHaveAttribute('aria-pressed', 'true')

  await choice('Light').click()
  await expect(body).toHaveCSS('background-color', light)
  await expect(barColor).toHaveAttribute('content', '#f0f0ed')
  await page.reload()
  await expect(choice('Light')).toHaveAttribute('aria-pressed', 'true')
  await expect(body).toHaveCSS('background-color', light)

  await choice('System').click()
  await expect(body).toHaveCSS('background-color', dark)
  await page.emulateMedia({ colorScheme: 'light' })
  await expect(body).toHaveCSS('background-color', light)
  await expect(barColor).toHaveAttribute('content', '#f0f0ed')
})

test('main areas, dashboard numbers and unknown addresses', async ({ page }) => {
  await page.goto('/')
  await expect(page.getByRole('main')).toContainText('5due')
  await expect(page.getByRole('progressbar', { name: 'Daily goal' })).toBeVisible()
  await expect(page.getByRole('link', { name: /Basic Astronomy/ })).toContainText('3 due')
  await expect(page.getByRole('link', { name: /Recent tests/ })).toContainText('Planets check, 67%')
  await page.getByRole('link', { name: /Looking back/ }).click()
  await expect(page.getByText('Longest streak6 days')).toBeVisible()

  const nav = page.getByRole('navigation', { name: 'Main' })
  for (const [area, heading] of [
    ['Subjects', 'Subjects'],
    ['Flashcards', 'Flashcards'],
    ['Tests', 'Tests'],
    ['Documents', 'Documents'],
    ['Statistics', 'Statistics'],
    ['Settings', 'Settings'],
    ['Dashboard', 'Dashboard'],
  ]) {
    await nav.getByRole('link', { name: area }).click()
    await expect(page.getByRole('heading', { level: 1, name: heading })).toBeVisible()
    await expect(nav.getByRole('link', { name: area })).toHaveAttribute('aria-current', 'page')
  }

  await page.goto('/does-not-exist')
  await page.getByRole('link', { name: 'Back to Dashboard' }).click()
  await expect(page).toHaveURL('/')
})

test.describe('on a phone', () => {
  test.use({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true })

  const box = async (locator: Locator) => (await locator.boundingBox())!

  test('dialog buttons have a gap', async ({ page }) => {
    await page.goto('/tests')
    await rowAction(page, 'Planets check', 'Delete')
    const dialog = page.getByRole('dialog', { name: 'Delete “Planets check”?' })
    await expect(dialog).toHaveCSS('opacity', '1')
    const [first, second] = [
      await box(dialog.getByRole('button', { name: 'Delete' })),
      await box(dialog.getByRole('button', { name: 'Cancel' })),
    ]
    expect(second.y - (first.y + first.height)).toBeGreaterThanOrEqual(7)
  })

  test('the tab bar holds everything, the rest is under "More"', async ({ page }) => {
    await page.goto('/')
    const nav = page.getByRole('navigation', { name: 'Main' })
    await expect(nav.getByRole('link')).toHaveText(['Dashboard', 'Subjects', 'Flashcards', 'Tests', 'More'])
    for (const [area, heading] of [
      ['Documents', 'Documents'],
      ['Statistics', 'Statistics'],
      ['Settings', 'Settings'],
    ]) {
      await nav.getByRole('link', { name: 'More' }).click()
      await expect(nav.getByRole('link', { name: 'More' })).toHaveAttribute('aria-current', 'page')
      await page.getByRole('main').getByRole('link', { name: area }).click()
      await expect(page.getByRole('heading', { level: 1, name: heading })).toBeVisible()
    }
  })

  for (const language of ['en', 'de'])
    test(`no page is wider than a small phone (${language})`, async ({ page }) => {
    await page.addInitScript((choice) => localStorage.setItem('scio-language', choice), language)
    await page.setViewportSize({ width: 320, height: 700 })
    for (const path of ['/', '/more', '/subjects', '/subjects/1', '/documents', '/flashcards', '/flashcards/1',
      '/tests', '/test/2', '/results/1', '/stats', '/create', '/flashcards/create', '/settings', '/settings/models', '/settings/providers',
      '/settings/templates', '/settings/account', '/settings/backup', '/flashcards/1/study']) {
      await page.goto(path)
      await expect(page.getByRole('heading').first()).toBeVisible()
      await page.waitForLoadState('networkidle')
      // Not innerWidth: on a phone it grows with what is too wide
      const extra = await page.evaluate(() => {
        const { scrollWidth, clientWidth } = document.documentElement
        return scrollWidth - clientWidth
      })
      expect(extra, path).toBeLessThanOrEqual(0)
    }
  })

  for (const language of ['en', 'de'])
    test(`page titles beside a button keep their words whole (${language})`, async ({ page }) => {
      await page.addInitScript((choice) => localStorage.setItem('scio-language', choice), language)
      for (const width of [390, 320]) {
        await page.setViewportSize({ width, height: 700 })
        for (const path of ['/subjects', '/subjects/1', '/documents', '/flashcards', '/flashcards/1', '/tests',
          '/settings/models', '/settings/templates']) {
          await page.goto(path)
          const title = page.getByRole('heading', { level: 1 })
          await expect(title).toBeVisible()
          // The button or the menu of the page
          await expect(page.getByTestId('page-actions').locator('a, button').first()).toBeInViewport({ ratio: 1 })
          const broken = await title.evaluate((h1) => {
            const text = h1.firstChild as Text
            return [...text.data.matchAll(/[^\s-]+/g)].map((word) => {
              const range = document.createRange()
              range.setStart(text, word.index)
              range.setEnd(text, word.index + word[0].length)
              return { word: word[0], lines: new Set([...range.getClientRects()].map(({ top }) => top)).size }
            }).filter(({ lines }) => lines > 1)
          })
          expect.soft(broken, `${path} at ${width} px`).toEqual([])
        }
      }
    })

  test('toasts leave the bottom navigation free', async ({ page }) => {
    await page.goto('/settings/models')
    await choose(page, page.getByLabel('Default model'), 'Gamma')
    await expect(toast(page)).toHaveText('Settings saved.')
    const message = await box(toast(page))
    const nav = await box(page.getByRole('navigation', { name: 'Main' }))
    expect(message.y + message.height).toBeLessThanOrEqual(nav.y)
  })
})
