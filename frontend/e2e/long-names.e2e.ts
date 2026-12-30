import type { Page } from '@playwright/test'
import { choose, expect, rowAction, test, toast } from './fixtures'

test.use({ viewport: { width: 320, height: 700 }, isMobile: true, hasTouch: true, allowedErrors: [/status of (404|409|500)/] })

/** No space and nothing else where a line could break, as in file names. */
const long = (name: string) => `${name}_Zusammenfassung_Herbstsemester_Version2_final_ueberarbeitet`

/** Gives everything that has a name a long one. */
async function useLongNames(page: Page) {
  const api = async (method: 'post' | 'put' | 'patch', path: string, options: Parameters<Page['request']['post']>[1]) => {
    const response = await page.request[method](`/api${path}`, options)
    expect(response.ok(), `${method} ${path}`).toBe(true)
    return response.json()
  }
  const upload = new FormData()
  upload.set('title', long('Dokument'))
  upload.set('doc_type', 'study_guide')
  upload.set('file', new File([long('Inhalt')], `${long('Datei')}.txt`, { type: 'text/plain' }))
  await api('post', '/documents/upload', { multipart: upload })
  const { id: model } = await api('post', '/models', {
    data: { name: long('Modell'), openrouter_id: `example/${long('modell')}`, description: long('Beschreibung') },
  })
  const settings = { ai_model_id: model, document_ids: [1], title: long('Vorlage'), num_questions: 5, num_choices: 3 }
  await api('post', '/tests/configs', { data: { ...settings, is_template: true, custom_prompt: long('Anweisung') } })
  await api('put', '/settings', { data: { default_ai_model_id: model, verification_model: `example/${long('modell')}` } })
  await api('put', '/subjects/1', {
    data: { title: long('Fach'), description: long('Beschreibung'), ai_model_id: model, document_ids: [1] },
  })
  for (const deck of [1, 2]) {
    await api('put', `/flashcards/decks/${deck}`, { data: { title: long(`Stapel${deck}`), description: long('Beschreibung') } })
  }
  for (const card of [1, 2, 3, 4, 5]) {
    await api('put', `/flashcards/cards/${card}`, { data: { front: long('Frage'), back: long('Antwort') } })
  }
  await api('patch', '/lectures/1', { data: { title: long('Notiz') } })
  await api('post', '/subjects/1/lectures', { data: { title: long('Notiz') } })
  await page.request.post('/e2e/auth?account=true')
  await page.request.post('/api/auth/login', { data: { username: 'demo', password: 'demo-password' } })
  await api('post', '/auth/keys', { data: { name: long('Programm').slice(0, 60) } })
}

/** Text that sticks out of the screen, and what makes something scroll sideways. */
async function tooWide(page: Page) {
  await page.waitForLoadState('networkidle')
  return page.evaluate(() => {
    // Not innerWidth: on a phone it grows with what is too wide
    const { clientWidth: screen, scrollWidth } = document.documentElement
    const found = scrollWidth > screen ? [`page: ${scrollWidth}px`] : []
    const texts = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT)
    while (texts.nextNode()) {
      const range = document.createRange()
      range.selectNodeContents(texts.currentNode)
      const { left, right, width } = range.getBoundingClientRect()
      // Cut off on purpose, or only for screen readers
      const cut = texts.currentNode.parentElement!.closest(
        '.truncate, [class*="line-clamp"], .sr-only, [aria-live="assertive"]'
      )
      if (width > 2 && !cut && (right > screen + 1 || left < -1)) {
        found.push(`text: ${texts.currentNode.textContent!.slice(0, 40)}`)
      }
    }
    for (const element of document.querySelectorAll('body *')) {
      const scrolls = ['auto', 'scroll'].includes(getComputedStyle(element).overflowX)
      if (scrolls && element.scrollWidth > element.clientWidth + 1) found.push(`scrolls: ${element.className}`)
    }
    return found
  })
}
const fits = async (page: Page, where: string) => expect.soft(await tooWide(page), where).toEqual([])

test('long names without spaces fit on every page', async ({ page }) => {
  await useLongNames(page)
  for (const path of ['/', '/more', '/subjects', '/subjects/1', '/documents', '/flashcards', '/flashcards/1',
    '/flashcards/1/study', '/flashcards/practice?decks=1,2&filter=all', '/flashcards/create?subject=1',
    '/tests', '/test/2', '/results/1', '/stats', '/create?subject=1', '/create?template=5', '/settings',
    '/settings/models', '/settings/providers', '/settings/templates', '/settings/keys']) {
    await page.goto(path)
    await expect(page.getByRole('heading').first()).toBeAttached()
    await fits(page, path)
  }
})

test('long names without spaces fit in dialogs, menus, lists and messages', async ({ page }) => {
  await useLongNames(page)
  const click = (name: string | RegExp) => page.getByRole('button', { name }).first().click()
  const menu = async (button: string, item: string) => {
    await click(button)
    await fits(page, `menu ${button}`)
    await page.getByRole('menuitem', { name: item }).click()
  }

  await page.goto('/flashcards/1')
  for (const item of ['Edit deck', 'Assign subject', 'Delete deck']) {
    await menu('More deck actions', item)
    await fits(page, item)
    if (item === 'Assign subject') {
      await page.getByRole('combobox').click()
      await fits(page, 'list of subjects')
      await page.keyboard.press('Escape')
      await expect(page.getByRole('listbox')).toHaveCount(0)
    }
    await page.keyboard.press('Escape')
    await expect(page.getByRole('dialog')).toHaveCount(0)
  }
  await page.getByRole('listitem').first().getByRole('button').click()
  await fits(page, 'edit card')
  await click('Delete')
  await fits(page, 'delete card')

  await page.goto('/flashcards/1/study')
  await click('Show answer')
  await fits(page, 'answer')
  await page.route('**/explanation', (route) =>
    route.fulfill({ json: { explanation: long('Erklaerung'), material: 'used' } })
  )
  await click('Explain')
  await expect(page.getByText(long('Erklaerung'))).toBeVisible()
  await fits(page, 'explanation')

  await page.goto('/flashcards')
  await click('Study several together')
  await fits(page, 'pick decks')

  await page.goto('/subjects/1')
  await menu('More subject actions', 'Edit subject')
  await click('Continue')
  await fits(page, 'documents of a subject')
  await click('Continue')
  await fits(page, 'model of a subject')
  await page.goto('/subjects/1')
  await rowAction(page, 'Planets check', 'Add questions')
  await fits(page, 'add questions')
  await page.goto('/subjects/1')
  await click(new RegExp(`^${long('Notiz')}`))
  await expect(page.locator('.ProseMirror')).toBeVisible()
  await fits(page, 'note')
  await click('Minimize editor')
  await fits(page, 'note, minimized')

  await page.goto('/documents')
  await rowAction(page, long('Dokument'), 'Split into chapters')
  await expect(page.getByText('No chapter headings found')).toBeVisible()
  await fits(page, 'split')
  await page.keyboard.press('Escape')
  await rowAction(page, long('Dokument'), 'Delete')
  await fits(page, 'delete document')
  // An error of the server with a long word
  await page.route('**/api/documents/*', (route) => route.fulfill({ status: 500, json: { detail: long('Fehler') } }))
  await page.getByRole('dialog').getByRole('button', { name: 'Delete' }).click()
  await expect(toast(page)).toContainText('Fehler')
  await fits(page, 'message')

  await page.goto('/settings/models')
  await page.getByLabel('Default model').click()
  await fits(page, 'list of models')
  await page.keyboard.press('Escape')
  await rowAction(page, long('Modell'), 'Delete')
  await fits(page, 'delete model')
  await page.goto('/settings/templates')
  await rowAction(page, long('Vorlage'), 'Show custom prompt')
  await fits(page, 'custom prompt')

  await page.goto('/create?subject=1')
  await click('Continue')
  await page.getByLabel('Test title / topic').fill(long('Test'))
  await fits(page, 'settings of a test')
  await click('Continue')
  await fits(page, 'summary of a test')
  await page.goto('/flashcards/create?subject=1')
  await click('Continue')
  await page.getByRole('radio', { name: 'Existing deck' }).click()
  await fits(page, 'settings of cards')

  await page.goto('/results/1')
  await click(/Flashcards from/)
  await choose(page, page.getByRole('combobox'), new RegExp(long('Stapel1')))
  await fits(page, 'cards from mistakes')
})
