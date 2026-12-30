/// <reference types="vite/client" />
import { afterEach, describe, expect, it } from 'vitest'
import { errorsDe } from './errors.de'
import { errorText, setLanguage } from '.'

const sources = import.meta.glob<string>('../../../../backend/app/**/*.py', {
  query: '?raw',
  import: 'default',
  eager: true,
})

/** Every code an error of the backend can have. */
function codesOfTheServer(): Set<string> {
  const code = /(?:ApiError|AuthError|UserError)\(\s*(?:\d+,\s*)?"([a-z_]+)"|api_error\(\s*\d+,\s*[^"]*?"([a-z_]+)"/g
  const found = Object.values(sources).flatMap((source) =>
    [...source.matchAll(code)].map((match) => match[1] ?? match[2]),
  )
  return new Set(found)
}

afterEach(() => setLanguage('en'))

describe('errors of the server', () => {
  it('have a German text for every code, and no text is left over', () => {
    const codes = codesOfTheServer()
    expect(codes.size).toBeGreaterThan(50)
    expect([...codes].filter((code) => !(code in errorsDe))).toEqual([])
    // The credit code is chosen by the status
    expect(Object.keys(errorsDe).filter((code) => !codes.has(code) && code !== 'openrouter_error')).toEqual([])
  })

  it('stay as they are in English and for unknown codes', () => {
    expect(errorText('Deck not found', 'deck_not_found')).toBe('Deck not found')
    setLanguage('de')
    expect(errorText('Deck not found', 'deck_not_found')).toBe('Diesen Stapel gibt es nicht mehr.')
    expect(errorText('Something new', 'something_new')).toBe('Something new')
  })

  it('put the values into the text', () => {
    setLanguage('de')
    expect(errorText('…', 'model_in_use', { config: 2, deck: 1, default: true })).toBe(
      'Das Modell wird noch verwendet, in 2 Tests, 1 Stapel, den Einstellungen als Standard. Wähle dort zuerst ein anderes.',
    )
    expect(errorText('OpenRouter API error (500): overloaded', 'openrouter_error')).toBe(
      'OpenRouter meldet einen Fehler: overloaded',
    )
  })
})
