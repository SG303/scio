import { useSyncExternalStore } from 'react'
import { de, type Texts } from './de'
import { en } from './en'
import { errorsDe } from './errors.de'

// The language of this device. `t` holds the texts of the current language and
// can be read everywhere, also outside of components: when the language
// changes, the whole page is built again (see main.tsx).

export type Language = 'de' | 'en'

export const LANGUAGES: { value: Language; label: string }[] = [
  { value: 'de', label: 'Deutsch' },
  { value: 'en', label: 'English' },
]

// public/theme.js reads the same key before the first paint
const STORAGE_KEY = 'scio-language'

function chosen(): Language | null {
  try {
    const value = localStorage.getItem(STORAGE_KEY)
    return value === 'de' || value === 'en' ? value : null
  } catch {
    return null
  }
}

const ofBrowser = (): Language => (navigator.language.toLowerCase().startsWith('en') ? 'en' : 'de')

let language: Language = chosen() ?? ofBrowser()
export let t: Texts = language === 'de' ? de : en

const listeners = new Set<() => void>()

export const isLanguageChosen = () => chosen() !== null

/** For Intl: Swiss formats in both languages. */
export const locale = () => (language === 'de' ? 'de-CH' : 'en-CH')

export function setLanguage(next: Language): void {
  try {
    localStorage.setItem(STORAGE_KEY, next)
  } catch {
    // storage unavailable (private mode): the choice lasts for this visit
  }
  if (typeof document !== 'undefined') document.documentElement.lang = next
  if (next === language) return
  language = next
  t = next === 'de' ? de : en
  listeners.forEach((listener) => listener())
}

/** What the server suggests, unless this device has its own choice. */
export function adoptLanguage(suggested: Language | null | undefined): void {
  if (suggested && !isLanguageChosen()) setLanguage(suggested)
}

export const useLanguage = (): Language =>
  useSyncExternalStore(
    (listener) => {
      listeners.add(listener)
      return () => {
        listeners.delete(listener)
      }
    },
    () => language,
  )

/**
 * What to show for an error of the server. English is its own message; a code
 * without a German text keeps it too, for example what an AI provider answered.
 */
export function errorText(message: string, code?: string, params: Record<string, unknown> = {}): string {
  const text = language === 'de' && code ? errorsDe[code] : undefined
  if (!text) return message
  return typeof text === 'string' ? text : text(params, message)
}
