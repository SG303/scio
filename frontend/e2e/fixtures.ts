import { test as base, expect, type Locator, type Page } from '@playwright/test'

export const WORKERS = 4
export const FIRST_PORT = 18910

/** Half a minute after NOW in backend/tests/e2e_server.py, so no saved time lies in the future. */
const NOW = new Date('2026-03-11T10:00:30Z')

// index.html loads Geist from Google Fonts; the tests serve these copies
const FONT_CSS = [
  ['Geist', '400 700'],
  ['Geist Mono', '400 500'],
]
  .map(
    ([family, weight]) => `@font-face {
      font-family: '${family}'; font-weight: ${weight}; font-display: block;
      src: url(https://fonts.gstatic.com/${family.replace(' ', '')}.woff2) format('woff2');
    }`
  )
  .join('\n')

type Fixtures = {
  /** Browser errors a test causes on purpose. */
  allowedErrors: RegExp[]
}

/**
 * Every test starts with the same sample data and the same fixed time. It
 * fails on errors in the browser console and on requests to other hosts.
 */
export const test = base.extend<Fixtures>({
  allowedErrors: [[], { option: true }],

  // eslint-disable-next-line no-empty-pattern
  baseURL: async ({}, provide, testInfo) => {
    await provide(`http://127.0.0.1:${FIRST_PORT + testInfo.parallelIndex}`)
  },

  page: async ({ page, baseURL, request, allowedErrors }, provide) => {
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
        const url = new URL(route.request().url())
        if (url.hostname === 'fonts.googleapis.com') {
          await route.fulfill({ contentType: 'text/css', body: FONT_CSS })
        } else if (url.hostname === 'fonts.gstatic.com') {
          await route.fulfill({
            path: `e2e/fonts${url.pathname}`,
            headers: { 'access-control-allow-origin': '*' },
          })
        } else {
          report(`Request to another host: ${url.href}`)
          await route.abort()
        }
      }
    )
    // Starts at NOW and runs on: a stopped clock would block the editor's autosave
    await page.clock.install({ time: NOW })

    const reset = await request.post('/e2e/reset')
    expect(reset.ok()).toBe(true)

    await provide(page)

    expect(problems).toEqual([])
  },
})

export { expect }

/** A row of the shared List component, found by the text of its title. */
export function row(page: Page, title: string): Locator {
  return page
    .locator('main div.relative')
    .filter({ has: page.getByText(title, { exact: true }) })
    .last()
}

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
