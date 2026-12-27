import { expect, test } from './fixtures'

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
  const newSubject = page.getByRole('button', { name: 'New Subject' })
  await newSubject.click()
  const dialog = page.getByRole('dialog')
  await expect(dialog.getByLabel('Subject Name')).toBeFocused()
  // Tab stays inside the dialog
  for (let i = 0; i < 6; i++) {
    await page.keyboard.press('Tab')
    await expect(dialog.locator(':focus')).toHaveCount(1)
  }
  await page.keyboard.press('Escape')
  await expect(dialog).toHaveCount(0)
})

test('the theme follows the system until it is switched, and is remembered', async ({ page }) => {
  const html = page.locator('html')
  await page.emulateMedia({ colorScheme: 'dark' })
  await page.goto('/')
  await expect(html).toHaveClass(/dark/)
  await page.getByRole('button', { name: 'Switch to light theme' }).click()
  await expect(html).not.toHaveClass(/dark/)
  await page.reload()
  await expect(page.getByRole('button', { name: 'Switch to dark theme' })).toBeVisible()
  await expect(html).not.toHaveClass(/dark/)
})

test('main areas, dashboard numbers and unknown addresses', async ({ page }) => {
  await page.goto('/')
  await expect(page.getByText('Longest: 6 days')).toBeVisible()
  await expect(page.getByRole('link', { name: /Basic Astronomy/ })).toContainText('3 due')

  const nav = page.getByRole('navigation', { name: 'Main' })
  for (const [area, heading] of [
    ['Subjects', 'Subjects'],
    ['Flashcards', 'Flashcard Decks'],
    ['Tests', 'Tests'],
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
