import type { Page } from '@playwright/test'
import { expect, lectureSaved, test, toast } from './fixtures'

type Shot = {
  name: string
  path: string
  /** Text that is only there once the page has its data. */
  ready: string
  /** Opens an overlay or walks to a later step first. */
  prepare?: (page: Page) => Promise<void>
  /** Only the visible part: overlays and full-screen pages. */
  viewport?: boolean
}

const click = (page: Page, name: string) => page.getByRole('button', { name }).first().click()

const shots: Shot[] = [
  // ----- Pages
  { name: 'dashboard', path: '/', ready: 'Recent tests' },
  { name: 'subjects', path: '/subjects', ready: 'Basic Astronomy' },
  { name: 'subject', path: '/subjects/1', ready: 'The inner planets' },
  {
    name: 'documents',
    path: '/documents',
    ready: 'Planets study guide',
    prepare: (page) => click(page, '2 chapters'),
  },
  { name: 'decks', path: '/flashcards', ready: 'Capitals' },
  { name: 'deck', path: '/flashcards/1', ready: 'Which planet spins on its side?' },
  { name: 'study-question', path: '/flashcards/1/study', ready: 'Red Planet', viewport: true },
  {
    name: 'study-answer',
    path: '/flashcards/1/study',
    ready: 'Red Planet',
    prepare: (page) => click(page, 'Show answer'),
    viewport: true,
  },
  {
    name: 'study-complete',
    path: '/flashcards/session-complete?session=1',
    ready: 'Time spent',
    viewport: true,
  },
  { name: 'tests', path: '/tests', ready: 'Planets final' },
  { name: 'take-test', path: '/test/2', ready: 'Which planet is closest to the Sun?' },
  { name: 'results', path: '/results/1', ready: 'Question review' },
  { name: 'stats', path: '/stats', ready: 'Reviews per day' },
  { name: 'more', path: '/more', ready: 'Appearance' },
  { name: 'create-test-materials', path: '/create?subject=1', ready: 'The inner planets' },
  {
    name: 'create-test-configure',
    path: '/create?template=4',
    ready: 'Quick quiz',
    prepare: (page) => click(page, 'Continue'),
  },
  { name: 'settings-models', path: '/settings', ready: 'Verification model' },
  { name: 'settings-providers', path: '/settings/providers', ready: 'ChatGPT subscription' },
  { name: 'settings-templates', path: '/settings/templates', ready: 'Quick quiz' },
  {
    name: 'lecture',
    path: '/subjects/1',
    ready: 'The inner planets',
    prepare: async (page) => {
      await click(page, 'The inner planets')
      await expect(page.getByText('for distances.')).toBeVisible()
    },
    viewport: true,
  },
  // ----- Open overlays
  {
    name: 'overlay-menu',
    path: '/flashcards',
    ready: 'Capitals',
    prepare: async (page) => {
      await click(page, 'Actions for Planets')
      await expect(page.getByRole('menu')).toBeVisible()
    },
    viewport: true,
  },
  {
    name: 'overlay-dialog-form',
    path: '/subjects',
    ready: 'Basic Astronomy',
    prepare: async (page) => {
      await click(page, 'New Subject')
      await expect(page.getByRole('dialog')).toBeVisible()
    },
    viewport: true,
  },
  {
    name: 'overlay-dialog-confirm',
    path: '/tests',
    ready: 'Planets final',
    prepare: async (page) => {
      await click(page, 'Actions for Planets check')
      await page.getByRole('menuitem', { name: 'Delete' }).click()
      await expect(page.getByRole('dialog')).toBeVisible()
    },
    viewport: true,
  },
  {
    name: 'overlay-select',
    path: '/create',
    ready: 'Planets study guide',
    prepare: async (page) => {
      await page.getByLabel('Subject (optional)').click()
      await expect(page.getByRole('listbox')).toBeVisible()
    },
    viewport: true,
  },
  {
    name: 'overlay-toast',
    path: '/settings',
    ready: 'Verification model',
    prepare: async (page) => {
      await page.getByLabel('Default model').click()
      await page.getByRole('option', { name: 'Gamma' }).click()
      await expect(toast(page)).toHaveText('Settings saved.')
    },
    viewport: true,
  },
  {
    name: 'overlay-explanation',
    path: '/flashcards/1/study',
    ready: 'Red Planet',
    prepare: async (page) => {
      await click(page, 'Show answer')
      await click(page, 'Explain')
      await expect(page.getByText('Iron oxide')).toBeVisible()
    },
    viewport: true,
  },
  {
    name: 'overlay-editor-menu',
    path: '/subjects/2',
    ready: 'No lectures yet.',
    prepare: async (page) => {
      await click(page, 'New lecture')
      await page.locator('.ProseMirror').click()
      const saved = lectureSaved(page)
      await page.keyboard.type('/')
      await expect(page.locator('.milkdown-slash-menu')).toBeVisible()
      await saved
      await expect(page.getByRole('status')).toHaveText('Saved')
    },
    viewport: true,
  },
]

for (const { name, path, ready, prepare, viewport } of shots) {
  test(name, async ({ page }) => {
    await page.goto(path)
    await expect(page.getByText(ready).first()).toBeVisible()
    await prepare?.(page)
    // The version changes with every release
    await page.getByText(/^Version \d/).evaluateAll((all) => all.forEach((el) => (el.textContent = 'Version 1.2.3')))
    // No hover state from the last click
    await page.mouse.move(0, 0)
    await page.waitForLoadState('networkidle')
    const fontLoaded = await page.evaluate(async () => {
      await document.fonts.ready
      return [...document.fonts].some((font) => font.family.includes('JetBrains Mono') && font.status === 'loaded')
    })
    expect(fontLoaded).toBe(true)
    if (!viewport) {
      // A window as tall as the page, so the fixed bottom bar covers nothing
      const { width } = page.viewportSize()!
      const height = await page.evaluate(() => document.documentElement.scrollHeight)
      await page.setViewportSize({ width, height })
    }
    await expect(page).toHaveScreenshot(`${name}.png`)
  })
}
