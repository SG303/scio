import type { Page } from '@playwright/test'
import { expect, lectureSaved, test, toast } from './fixtures'

test.use({ allowedErrors: [/status of 401/] })

type Shot = {
  name: string
  path: string
  /** Text that is only there once the page has its data. */
  ready: string
  /** Changes the sign-in on the server first, see set_auth in e2e_server.py. */
  auth?: string
  /** Opens an overlay or walks to a later step first. */
  prepare?: (page: Page) => Promise<void>
  /** Only the visible part: overlays and full-screen pages. */
  viewport?: boolean
  signedIn?: boolean
  language?: 'de'
}

const signIn = (page: Page) =>
  page.request.post('/api/auth/login', { data: { username: 'demo', password: 'demo-password' } })

const click = (page: Page, name: string) => page.getByRole('button', { name }).first().click()

const shots: Shot[] = [
  // ----- Pages
  { name: 'dashboard', path: '/', ready: 'Looking back' },
  { name: 'subjects', path: '/subjects', ready: 'Basic Astronomy' },
  { name: 'subject', path: '/subjects/1', ready: 'The inner planets' },
  {
    name: 'documents',
    path: '/documents',
    ready: 'Planets study guide',
    prepare: (page) => click(page, '2 chapters'),
  },
  { name: 'decks', path: '/flashcards', ready: 'Capitals' },
  {
    name: 'decks-pick',
    path: '/flashcards',
    ready: 'Capitals',
    prepare: async (page) => {
      await click(page, 'Study several together')
      await page.getByRole('checkbox', { name: 'Planets' }).click()
    },
    viewport: true,
  },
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
    ready: 'Session complete',
    viewport: true,
  },
  { name: 'tests', path: '/tests', ready: 'Planets final' },
  { name: 'take-test', path: '/test/2', ready: 'Which planet is closest to the Sun?', viewport: true },
  { name: 'results', path: '/results/1', ready: 'Question review' },
  { name: 'stats', path: '/stats', ready: 'Longest streak' },
  { name: 'more', path: '/more', ready: 'Appearance' },
  { name: 'create-test-materials', path: '/create?subject=1', ready: 'The inner planets' },
  {
    name: 'create-test-configure',
    path: '/create?template=4',
    ready: 'Quick quiz',
    prepare: (page) => click(page, 'Continue'),
  },
  { name: 'settings', path: '/settings', ready: 'none connected' },
  { name: 'settings-models', path: '/settings/models', ready: 'Verification model' },
  { name: 'settings-providers', path: '/settings/providers', ready: 'ChatGPT subscription' },
  { name: 'settings-account-setup', path: '/settings/account', ready: 'One-time code' },
  { name: 'settings-account', path: '/settings/account', ready: 'Change password', auth: 'account=true', signedIn: true },
  {
    name: 'settings-account-new-key',
    path: '/settings/keys',
    ready: 'For other programs',
    auth: 'account=true',
    signedIn: true,
    prepare: async (page) => {
      for (const name of ['life-hub', 'Obsidian']) {
        await click(page, 'New key')
        await page.getByLabel('For which program?').fill(name)
        await click(page, 'Create key')
        // A new one every time, so always the same for the picture
        await page.getByTestId('new-key').evaluate((el) => (el.textContent = 'scio_example-not-a-real-key-0000000000000000000'))
        if (name === 'life-hub') await click(page, 'Done')
      }
    },
  },
  { name: 'sign-in', path: '/', ready: 'Password', auth: 'required=true&account=true' },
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
  // ----- German, one page of every kind
  { name: 'de-start', path: '/', ready: 'Rückblick', language: 'de' },
  { name: 'de-deck', path: '/flashcards/1', ready: 'Which planet spins on its side?', language: 'de' },
  { name: 'de-settings', path: '/settings', ready: 'keiner verbunden', language: 'de' },
  // ----- Open overlays
  {
    name: 'overlay-sign-in',
    path: '/flashcards/1/study',
    ready: 'Red Planet',
    auth: 'required=true&account=true',
    signedIn: true,
    prepare: async (page) => {
      await page.request.post('/e2e/auth?expire=true')
      await click(page, 'Show answer')
      await page.getByRole('button', { name: /^Good/ }).click()
      await expect(page.getByText('safe on this device')).toBeVisible()
      await expect(page.getByText('What is the third planet')).toBeVisible()
    },
    viewport: true,
  },
  {
    name: 'signed-out-bar',
    path: '/flashcards/1/study',
    ready: 'Red Planet',
    auth: 'required=true&account=true',
    signedIn: true,
    prepare: async (page) => {
      await page.request.post('/e2e/auth?expire=true')
      await click(page, 'Show answer')
      await page.getByRole('button', { name: /^Good/ }).click()
      await click(page, 'Later')
      await expect(page.getByText('1 rating waits').last()).toBeVisible()
      await expect(page.getByText('What is the third planet')).toBeVisible()
    },
    viewport: true,
  },
  {
    name: 'overlay-menu',
    path: '/flashcards/1',
    ready: 'Which planet spins on its side?',
    prepare: async (page) => {
      await click(page, 'More deck actions')
      await expect(page.getByRole('menu')).toBeVisible()
    },
    viewport: true,
  },
  {
    name: 'overlay-dialog-form',
    path: '/subjects',
    ready: 'Basic Astronomy',
    prepare: async (page) => {
      await click(page, 'New subject')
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
    path: '/settings/models',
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

for (const { name, path, ready, auth, signedIn, prepare, viewport, language } of shots) {
  test(name, async ({ page }) => {
    if (auth) await page.request.post(`/e2e/auth?${auth}`)
    if (signedIn) await signIn(page)
    if (language) await page.addInitScript((choice) => localStorage.setItem('scio-language', choice), language)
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
