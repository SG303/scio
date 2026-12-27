import { choose, expect, row, rowAction, test } from './fixtures'

test('take a test, review the result and turn mistakes into cards', async ({ page }) => {
  await page.goto('/tests')
  await row(page, 'Planets final').getByRole('link', { name: 'Planets final' }).click()
  await expect(page.getByRole('heading', { name: 'Planets final' })).toBeVisible()
  await expect(page.getByText('0 of 3 answered')).toBeVisible()

  // Right by click, wrong by keyboard, the last one stays open
  await page.getByRole('radio', { name: 'Mercury' }).click()
  await expect(page.getByRole('radio', { name: 'Mercury' })).toBeChecked()
  await expect(page.getByText('1 of 3 answered')).toBeVisible()
  await expect(page.getByLabel('Saved')).toBeVisible()
  await page.keyboard.press('Enter')
  await expect(page.getByText('Which planet is the largest?')).toBeVisible()
  await page.keyboard.press('2')
  await expect(page.getByRole('radio', { name: 'Saturn' })).toBeChecked()
  await expect(page.getByLabel('Saved')).toBeVisible()

  // Answers survive a reload
  await page.reload()
  await expect(page.getByText('2 of 3 answered')).toBeVisible()
  await expect(page.getByRole('radio', { name: 'Mercury' })).toBeChecked()

  await page.getByRole('button', { name: 'Submit Test' }).click()
  const submit = page.getByRole('dialog', { name: 'Submit Test?' })
  await expect(submit).toContainText('Warning: You have 1 unanswered question.')
  await submit.getByRole('button', { name: 'Continue Test' }).click()
  await page.getByRole('button', { name: 'Question 3' }).click()
  await expect(page.getByText('How many moons does Mars have?')).toBeVisible()
  await page.getByRole('button', { name: 'Submit Test' }).first().click()
  await submit.getByRole('button', { name: 'Submit Test' }).click()

  await expect(page).toHaveURL('/results/3')
  await expect(page.getByText('33%')).toBeVisible()
  await expect(page.getByRole('img', { name: '1 of 3 correct' })).toBeVisible()
  await expect(page.getByRole('article').nth(1)).toContainText('BSaturnYour answer')
  await expect(page.getByRole('article').nth(2)).toContainText('You did not answer this question')

  await page.getByRole('button', { name: 'Create Flashcards from Mistakes' }).click()
  const dialog = page.getByRole('dialog', { name: 'Create Flashcards from Mistakes' })
  await choose(page, dialog.getByRole('combobox'), 'Planets (5 cards)')
  await dialog.getByRole('button', { name: 'Create 2 Flashcards' }).click()
  await expect(dialog).toBeHidden()
  await page.goto('/flashcards/1')
  await expect(row(page, 'Which planet is the largest?')).toBeVisible()
})

test.describe('without AI', () => {
  // The server knows no progress for the generation that is answered here
  test.use({ allowedErrors: [/status of 404/] })

  test('create a test in the wizard from a template', async ({ page }) => {
    // The generation itself needs an AI: answer it with an existing test
    let sent: unknown
    await page.route('**/api/tests/create-and-generate*', async (route) => {
      sent = route.request().postDataJSON()
      const existing = await route.fetch({
        url: new URL('/api/tests/2', route.request().url()).href,
        method: 'GET',
      })
      await route.fulfill({ response: existing })
    })

    await page.goto('/create')
    await choose(page, page.getByLabel('Subject (optional)'), 'Basic Astronomy')
    // The subject's default document and its lectures appear
    await expect(page.getByRole('checkbox', { name: 'Planets study guide' })).toBeChecked()
    await page.getByRole('checkbox', { name: 'The inner planets' }).click()
    await choose(page, page.getByLabel('Start from template (optional)'), 'Quick quiz')
    await page.getByRole('button', { name: 'Continue' }).click()

    await expect(page.getByLabel('Test Title / Topic')).toHaveValue('Quick quiz')
    await page.getByLabel('Test Title / Topic').fill('Inner planets quiz')
    await expect(page.getByLabel('Choices per Question')).toHaveText('3 choices')
    await choose(page, page.getByLabel('Number of Questions'), '15 questions')
    await page.getByRole('radio', { name: 'Gamma' }).click()
    await choose(page, page.getByLabel('Language'), 'Other…')
    await page.getByLabel('Other language').fill('Portuguese')
    await page.getByRole('button', { name: 'Continue' }).click()

    await expect(page.getByRole('main')).toContainText('SubjectBasic Astronomy')
    await page.getByRole('button', { name: 'Generate Test' }).click()
    await expect(page).toHaveURL('/test/2')
    expect(sent).toMatchObject({
      title: 'Inner planets quiz',
      num_questions: 15,
      num_choices: 3,
      ai_model_id: 3,
      document_ids: [1],
      lecture_ids: [1],
      subject_id: 1,
      custom_prompt: 'Keep the questions short.',
      language: 'Portuguese',
    })
  })
})

test('delete a test', async ({ page }) => {
  await page.goto('/tests')
  await rowAction(page, 'Planets check', 'Delete')
  await page.getByRole('dialog', { name: 'Delete Test' }).getByRole('button', { name: 'Delete' }).click()
  await expect(page.getByText('Planets check')).toHaveCount(0)
  await expect(row(page, 'Solar system basics')).toBeVisible()
})
