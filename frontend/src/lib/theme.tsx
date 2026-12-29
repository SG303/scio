import { createContext, useCallback, useContext, useEffect, useState, type ReactNode } from 'react'

// Light/dark theme. "system" follows the device; "light" and "dark" pin one
// with data-theme on <html> (see tokens.css) and are remembered on this device.
// The inline script in index.html does the same before the first paint.

export type ThemeChoice = 'system' | 'light' | 'dark'

const STORAGE_KEY = 'scio-theme'
// --bg in tokens.css
const THEME_COLORS = { light: '#f0f0ed', dark: '#191a18' }

function readChoice(): ThemeChoice {
  try {
    const value = localStorage.getItem(STORAGE_KEY)
    return value === 'light' || value === 'dark' ? value : 'system'
  } catch {
    return 'system'
  }
}

function applyTheme(choice: ThemeChoice, systemIsDark: boolean) {
  const root = document.documentElement
  if (choice === 'system') root.removeAttribute('data-theme')
  else root.setAttribute('data-theme', choice)
  const dark = choice === 'dark' || (choice === 'system' && systemIsDark)
  document
    .querySelector('meta[name="theme-color"]')
    ?.setAttribute('content', THEME_COLORS[dark ? 'dark' : 'light'])
}

type ThemeContextValue = {
  choice: ThemeChoice
  setChoice: (choice: ThemeChoice) => void
}

const ThemeContext = createContext<ThemeContextValue | null>(null)

export function ThemeProvider({ children }: { children: ReactNode }) {
  const [choice, setStoredChoice] = useState<ThemeChoice>(readChoice)

  useEffect(() => {
    const media = window.matchMedia('(prefers-color-scheme: dark)')
    const apply = () => applyTheme(choice, media.matches)
    apply()
    media.addEventListener('change', apply)
    return () => media.removeEventListener('change', apply)
  }, [choice])

  const setChoice = useCallback((next: ThemeChoice) => {
    try {
      if (next === 'system') localStorage.removeItem(STORAGE_KEY)
      else localStorage.setItem(STORAGE_KEY, next)
    } catch {
      // storage unavailable (private mode): the choice lasts for this visit
    }
    setStoredChoice(next)
  }, [])

  return <ThemeContext.Provider value={{ choice, setChoice }}>{children}</ThemeContext.Provider>
}

export function useTheme(): ThemeContextValue {
  const context = useContext(ThemeContext)
  if (!context) throw new Error('useTheme must be used inside ThemeProvider')
  return context
}
