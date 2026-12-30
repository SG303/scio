import type { Page } from '@playwright/test'
import { card, expect, PASSWORD, test, toast } from './fixtures'

/** Ends the sign-in on the server; the browser still has its cookie. */
const expire = (page: Page) => page.request.post('/e2e/auth')

const sheet = (page: Page) => page.getByRole('dialog', { name: 'Please sign in again' })
const bar = (page: Page) => page.getByRole('status').filter({ hasText: 'Not signed in' }).last()

async function signIn(page: Page, password = PASSWORD) {
  const name = page.getByLabel('User name')
  if ((await name.inputValue()) === '') await name.fill('demo')
  await page.getByLabel('Password').fill(password)
  const answered = page.waitForResponse('**/api/auth/login')
  await page.getByRole('button', { name: 'Sign in', exact: true }).last().click()
  await answered
}

async function rate(page: Page, question: string, rating: string) {
  await expect(card(page)).toContainText(question)
  await card(page).click()
  await page.getByRole('button', { name: new RegExp(`^${rating}`) }).click()
}
/** Ratings of deck 1 on the server; the browser of the test must be signed in. */
async function stored(page: Page) {
  const { per_deck } = await (await page.request.get('/api/flashcards/analytics')).json()
  return per_deck.find((deck: { deck_id: number }) => deck.deck_id === 1).review_count as number
}

test.use({ allowedErrors: [/status of (400|401|429)|ERR_FAILED/] })

test('create the account with the code, change the password, sign out and in', async ({ page }) => {
  const { code } = await (await page.request.post('/e2e/auth?account=false')).json()
  await page.goto('/settings/account')
  await expect(page.getByRole('heading', { name: 'Create your account' })).toBeVisible()

  const fill = async (label: string, text: string) => page.getByLabel(label, { exact: true }).fill(text)
  await fill('One-time code', 'WRONG-23')
  await fill('User name', 'Demo')
  await fill('Password', PASSWORD)
  await fill('Repeat password', 'something else')
  await page.getByRole('button', { name: 'Create account' }).click()
  await expect(page.getByRole('alert')).toHaveText('The two passwords are not the same.')
  await fill('Repeat password', PASSWORD)
  await page.getByRole('button', { name: 'Create account' }).click()
  await expect(page.getByRole('alert')).toHaveText('The setup code is not correct.')
  await fill('One-time code', code.toLowerCase())
  await page.getByRole('button', { name: 'Create account' }).click()
  // On to the page that was asked for
  await expect(page.getByRole('heading', { name: 'Signed in as demo' })).toBeVisible()

  await fill('Current password', 'wrong-password')
  await fill('New password', 'new-password-1')
  await fill('Repeat new password', 'new-password-1')
  await page.getByRole('button', { name: 'Change password' }).click()
  await expect(page.getByRole('alert')).toHaveText('The current password is wrong.')
  await fill('Current password', PASSWORD)
  await page.getByRole('button', { name: 'Change password' }).click()
  await expect(toast(page)).toHaveText('Password changed. Other devices are signed out.')

  await page.getByRole('button', { name: 'Sign out', exact: true }).click()
  await expect(page.getByRole('heading', { name: 'Sign in' })).toBeVisible()
  await expect(page.getByRole('navigation')).toHaveCount(0)
  await signIn(page)
  await expect(page.getByRole('alert')).toHaveText('User name or password is wrong.')
  await signIn(page, 'new-password-1')
  await expect(page.getByRole('heading', { name: 'Signed in as demo' })).toBeVisible()
})

test('a key for another program: create, use, revoke', async ({ page, playwright, baseURL }) => {
  await page.goto('/settings')
  await page.getByRole('link', { name: 'API keys' }).click()
  await page.getByRole('button', { name: 'New key' }).click()
  await page.getByLabel('For which program?').fill('life-hub')
  await page.getByRole('button', { name: 'Create key' }).click()
  const key = (await page.getByTestId('new-key').innerText()).trim()
  expect(key).toMatch(/^scio_[\w-]{43}$/)
  await page.getByRole('button', { name: 'Copy' }).click()
  await expect(page.getByRole('button', { name: 'Copied' })).toBeVisible()

  // Without the cookie of the browser, like life-hub does it
  const program = await playwright.request.newContext({ baseURL, extraHTTPHeaders: { authorization: `Bearer ${key}` } })
  expect((await program.get('/api/flashcards/streak')).status()).toBe(200)
  expect(await (await program.post('/api/subjects', { data: { title: 'x' } })).json()).toMatchObject({
    code: 'session_required',
  })

  // Gone for good once it was closed, and the use shows
  await page.getByRole('button', { name: 'Done' }).click()
  await page.reload()
  await expect(page.getByText('Used just now')).toBeVisible()
  await expect(page.getByText(key)).toHaveCount(0)

  await page.getByRole('button', { name: 'Revoke life-hub' }).click()
  await page.getByRole('button', { name: 'Keep' }).click()
  await page.getByRole('button', { name: 'Revoke life-hub' }).click()
  await page.getByRole('button', { name: 'Revoke', exact: true }).click()
  await expect(toast(page)).toHaveText('Key "life-hub" revoked.')
  await expect(page.getByRole('heading', { name: 'life-hub' })).toHaveCount(0)
  expect((await program.get('/api/flashcards/streak')).status()).toBe(401)
  await program.dispose()
})

test.describe('signed out', () => {
  test('nothing shows before signing in', async ({ page }) => {
    await expire(page)
    await page.goto('/subjects')
    await expect(page.getByRole('heading', { name: 'Sign in' })).toBeVisible()
    await expect(page.getByText('Basic Astronomy')).toHaveCount(0)
    await expect(sheet(page)).toHaveCount(0)
    await signIn(page)
    await expect(page.getByText('Basic Astronomy')).toBeVisible()
  })

  test('the sign-in page is German on a device in German', async ({ page }) => {
    await page.addInitScript(() => localStorage.setItem('scio-language', 'de'))
    await expire(page)
    await page.goto('/flashcards/1/study')
    await expect(page.getByRole('heading', { name: 'Anmelden' })).toBeVisible()
    await page.getByLabel('Benutzername').fill('demo')
    await page.getByLabel('Passwort').fill(PASSWORD)
    await page.getByRole('button', { name: 'Anmelden' }).click()
    await expect(card(page)).toContainText('Red Planet')
  })

  test('opened without a connection, the page stays open when the sign-in has expired', async ({ page }) => {
    await page.goto('/flashcards/1/study')
    await expect(card(page)).toContainText('Red Planet')
    const before = await stored(page)
    await page.route('**/api/**', (route) => route.abort())
    await page.reload()
    await rate(page, 'Red Planet', 'Good')
    await expect(card(page)).toContainText('third planet')

    await expire(page)
    await page.unroute('**/api/**')
    await page.evaluate(() => window.dispatchEvent(new Event('online')))
    // The connection is back, but the page and the card on it stay
    await expect(bar(page)).toContainText('1 rating waits on this device')
    await rate(page, 'third planet', 'Good')
    await expect(bar(page)).toContainText('2 ratings wait on this device')
    await expect(sheet(page)).toHaveCount(0)
    await bar(page).getByRole('button', { name: 'Sign in' }).click()
    await signIn(page)
    await expect(sheet(page)).toHaveCount(0)
    await expect(card(page)).toContainText('brightest rings')
    await expect.poll(() => stored(page)).toBe(before + 2)
  })

  test('studying: ratings wait through two expiries and count once', async ({ page }) => {
    await page.goto('/flashcards/1/study')
    await rate(page, 'Red Planet', 'Good')
    await expect(card(page)).toContainText('third planet')
    const before = await stored(page)

    // First expiry: "Later", and studying goes on
    await expire(page)
    await rate(page, 'third planet', 'Easy')
    await expect(sheet(page)).toContainText('1 rating is safe on this device')
    // Keys typed into the sheet do not rate or answer behind it
    await page.keyboard.type('1234')
    await expect(page.getByLabel('Password')).toHaveValue('1234')
    await page.keyboard.press('Escape')
    await expect(sheet(page)).toHaveCount(0)
    await expect(bar(page)).toContainText('1 rating waits on this device')
    await rate(page, 'brightest rings', 'Easy')
    await expect(page.getByRole('heading', { name: 'Ratings still to be saved' })).toBeVisible()
    await expect(sheet(page)).toHaveCount(0)

    // They survive a reload, which leads to the sign-in page
    await page.reload()
    await expect(page.getByText('2 ratings wait on this device')).toBeVisible()
    await signIn(page)
    await expect(page.getByRole('button', { name: 'Continue Session' })).toBeVisible()
    await expect.poll(() => stored(page)).toBe(before + 2)

    // Second expiry, on another deck: the same again, and signing in at once
    await page.goto('/flashcards/2/study')
    await expect(card(page)).toContainText('Norway')
    await expire(page)
    await rate(page, 'Norway', 'Easy')
    await expect(sheet(page)).toBeVisible()
    await signIn(page)
    await expect(sheet(page)).toHaveCount(0)
    await expect(bar(page)).toHaveCount(0)
    await expect(card(page)).toContainText('Kenya')
    await expect
      .poll(() => page.evaluate(() => localStorage.getItem('scio:offline:reviews')))
      .not.toMatch(/"clientReviewId":"[^"]+"}/)
    expect(await stored(page)).toBe(before + 2)
  })

  test('notes: nothing typed is lost, and typing is not interrupted', async ({ page }) => {
    await page.goto('/subjects/1')
    await page.getByRole('button', { name: 'The inner planets', exact: true }).click()
    const editor = page.locator('.ProseMirror')
    // Loaded first: a note that cannot be loaded would rightly ask to sign in
    await expect(editor).toContainText('for distances.')
    for (const round of ['First', 'Second']) {
      await expire(page)
      await editor.getByText('for distances.').click()
      await page.keyboard.press('Control+End')
      await page.keyboard.type(` ${round} addition`, { delay: 5 })
      const dock = page.getByRole('dialog', { name: 'Lecture notes' })
      await expect(dock.getByText('Not signed in. Kept on this device')).toBeVisible()
      await expect(sheet(page)).toHaveCount(0)
      await dock.getByRole('button', { name: 'Sign in' }).click()
      await signIn(page)
      await expect(dock.getByRole('status')).toHaveText('Saved')
    }
    const { content } = await (await page.request.get('/api/lectures/1')).json()
    expect(content).toContain('First addition Second addition')
  })

  test('a form waits for the sign-in and is saved once', async ({ page }) => {
    await page.goto('/flashcards/1')
    await page.getByRole('button', { name: 'Add new card' }).click()
    await page.getByLabel('Question').fill('Which planet is the coldest?')
    await page.getByLabel('Answer').fill('Uranus')
    await expire(page)
    const save = page.getByRole('dialog', { name: 'Add new card' }).getByRole('button', { name: 'Save' })
    await save.click()

    // "Later": the text is still there
    await sheet(page).getByRole('button', { name: 'Later' }).click()
    await expect(page.getByLabel('Question')).toHaveValue('Which planet is the coldest?')
    await save.click()
    await signIn(page, 'wrong-password')
    await expect(sheet(page).getByRole('alert')).toHaveText('User name or password is wrong.')
    await signIn(page)
    await expect(page.getByRole('dialog')).toHaveCount(0)
    await expect(page.getByText('Which planet is the coldest?')).toBeVisible()
    const deck = await (await page.request.get('/api/flashcards/decks/1')).json()
    expect(deck.total_cards).toBe(6)
  })

  test('the background never opens the sheet, a new page does', async ({ page }) => {
    await page.goto('/')
    await expect(page.getByText('Recent tests')).toBeVisible()
    for (const _ of ['first', 'second']) {
      await expire(page)
      // Coming back to the tab refreshes what is shown. More than once, because
      // answers to requests from before the expiry may still arrive.
      await expect(async () => {
        await page.clock.fastForward('06:00')
        await page.evaluate(() => document.dispatchEvent(new Event('visibilitychange', { bubbles: true })))
        await expect(bar(page)).toBeVisible({ timeout: 1000 })
      }).toPass()
      await expect(page.getByText('Recent tests')).toBeVisible()
      await expect(sheet(page)).toHaveCount(0)
      await bar(page).getByRole('button', { name: 'Sign in' }).click()
      await signIn(page)
      await expect(bar(page)).toHaveCount(0)
    }
    await expire(page)
    await page.getByRole('navigation', { name: 'Main' }).getByRole('link', { name: 'Statistics' }).click()
    await expect(sheet(page)).toBeVisible()
    await signIn(page)
    await expect(page.getByRole('heading', { name: 'Reviews per day' })).toBeVisible()
  })

  test('signing in in another tab closes the sheet', async ({ page, context }) => {
    await page.goto('/settings/models')
    await expect(page.getByText('Verification model').first()).toBeVisible()
    await expire(page)
    await page.getByRole('switch').first().click()
    await expect(sheet(page)).toBeVisible()
    await context.request.post('/api/auth/login', {
      data: { username: 'demo', password: PASSWORD },
      headers: { origin: new URL(page.url()).origin },
    })
    await page.evaluate(() => window.dispatchEvent(new Event('focus')))
    await expect(sheet(page)).toHaveCount(0)
    await expect(page.getByRole('switch').first()).not.toBeChecked()
  })

  test('without a connection nobody is signed out', async ({ page }) => {
    await page.goto('/flashcards/1/study')
    await expect(card(page)).toBeVisible()
    await page.route('**/api/**', (route) => route.abort())
    await rate(page, 'Red Planet', 'Good')
    await expect(page.getByText('Offline, saved on this device')).toBeVisible()
    await expect(sheet(page)).toHaveCount(0)
    await page.unroute('**/api/**')
  })
})
