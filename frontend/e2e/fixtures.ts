import { test as base, expect, type Locator, type Page } from '@playwright/test'

export const WORKERS = 4
export const FIRST_PORT = 18910

/** Of the invented account "demo", see backend/tests/e2e_server.py. */
export const PASSWORD = 'demo-password'

/** Half a minute after NOW in backend/tests/e2e_server.py, so no saved time lies in the future. */
const NOW = new Date('2026-03-11T10:00:30Z')

type Fixtures = {
  /** Browser errors a test causes on purpose. */
  allowedErrors: RegExp[]
}

/**
 * Every test starts signed in, with the same sample data and the same fixed time. It
 * fails on errors in the browser console and on requests to other hosts.
 */
export const test = base.extend<Fixtures>({
  allowedErrors: [[], { option: true }],

  // eslint-disable-next-line no-empty-pattern
  baseURL: async ({}, provide, testInfo) => {
    await provide(`http://127.0.0.1:${FIRST_PORT + testInfo.parallelIndex}`)
  },

  page: async ({ page, baseURL, allowedErrors }, provide) => {
    const problems: string[] = []
    const report = (text: string) => {
      if (!allowedErrors.some((allowed) => allowed.test(text))) problems.push(text)
    }
    page.on('pageerror', (error) => report(`Uncaught: ${error.message}`))
    page.on('console', (message) => {
      if (message.type() === 'error') report(`Console: ${message.text()}`)
    })

    await page.route(
      (url) => url.origin !== baseURL,
      async (route) => {
        report(`Request to another host: ${route.request().url()}`)
        await route.abort()
      }
    )
    // Starts at NOW and runs on: a stopped clock would block the editor's autosave
    await page.clock.install({ time: NOW })

    // Not the fixture `request`: this one shares its cookies with the page
    const reset = await page.request.post('/e2e/reset')
    expect(reset.ok()).toBe(true)

    await provide(page)

    expect(problems).toEqual([])
  },
})

export { expect }

/** Writes to the server like the page would: a browser always names the origin. */
export async function write(
  page: Page,
  method: 'post' | 'put' | 'patch',
  path: string,
  options: Parameters<Page['request']['post']>[1]
) {
  const { origin } = new URL((await page.request.get('/api/health')).url())
  const response = await page.request[method](`/api${path}`, { ...options, headers: { origin } })
  expect(response.ok(), `${method} ${path}`).toBe(true)
  return response.json()
}

/** A row of the shared List component, found by the text of its title. */
export function row(page: Page, title: string): Locator {
  return page
    .locator('main div.relative')
    .filter({ has: page.getByText(title, { exact: true }) })
    .last()
}

/** The question, and the answer once it is shown; a click shows it. */
export const card = (page: Page): Locator => page.getByTestId('card')

/** Opens a row's "more" menu and picks an entry. */
export async function rowAction(page: Page, title: string, action: string) {
  await page.getByRole('button', { name: `Actions for ${title}` }).click()
  await page.getByRole('menuitem', { name: action }).click()
}

/** Opens a select (Radix) and picks an option. */
export async function choose(page: Page, select: Locator, option: string | RegExp) {
  await select.click()
  await page.getByRole('option', { name: option }).click()
  await expect(page.getByRole('listbox')).toHaveCount(0)
}

/** The next save of lecture notes; call it before typing. */
export function lectureSaved(page: Page) {
  return page.waitForResponse(
    (response) => response.request().method() === 'PATCH' && response.url().includes('/api/lectures/')
  )
}

/** The visible toast. Its text alone also matches Radix's short-lived copy for screen readers. */
export function toast(page: Page): Locator {
  return page.getByRole('region', { name: /Notifications/ }).getByRole('listitem')
}
