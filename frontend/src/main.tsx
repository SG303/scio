import React from 'react'
import ReactDOM from 'react-dom/client'
import { QueryCache, QueryClient, QueryClientProvider } from '@tanstack/react-query'
import App from './App'
import { Toaster } from '@/components/Toaster'
import { ThemeProvider } from '@/lib/theme'
import { LectureEditorProvider } from '@/lib/lectureEditor'
import { isLanguageChosen, keepLanguage, useLanguage } from '@/lib/i18n'
import { gate } from '@/lib/session'
import { isSignedOut } from '@/services/api'
import './index.css'

// After an update, a page that is still open asks for parts of the old version
// that no longer exist, e.g. the note editor. Loading the page again fetches
// the new version; at most once a minute, in case something else is wrong.
window.addEventListener('vite:preloadError', (event) => {
  const key = 'scio-reloaded-at'
  try {
    if (Date.now() - Number(sessionStorage.getItem(key)) < 60_000) return
    sessionStorage.setItem(key, String(Date.now()))
  } catch {
    return
  }
  event.preventDefault()
  window.location.reload()
})

const queryClient = new QueryClient({
  queryCache: new QueryCache({
    onError: (error, query) => {
      // Refreshed in the background after the sign-in expired: the page keeps
      // what it shows. Marked, so it is loaded after signing in (see App.tsx).
      if (isSignedOut(error) && query.state.data !== undefined) {
        query.setState({ ...query.state, status: 'success', error: null, isInvalidated: true })
      }
    },
  }),
  defaultOptions: {
    queries: {
      staleTime: 1000 * 60 * 5, // 5 minutes
      retry: (failures, error) => failures < 1 && !isSignedOut(error),
    },
  },
})

/**
 * Renders everything again when the language changes, because the texts are read
 * while rendering. Never with a `key`: building the page anew would lose what is
 * typed, an open note or a study session.
 */
function Scio() {
  useLanguage()
  return (
    <>
      <App />
      {/* P3.1: global toast notifications for failed backend calls */}
      <Toaster />
    </>
  )
}

function render() {
  keepLanguage()
  ReactDOM.createRoot(document.getElementById('root')!).render(
    <React.StrictMode>
      <ThemeProvider>
        <QueryClientProvider client={queryClient}>
          <LectureEditorProvider>
            <Scio />
          </LectureEditorProvider>
        </QueryClientProvider>
      </ThemeProvider>
    </React.StrictMode>,
  )
}

const checked = gate.check()
if (isLanguageChosen()) {
  // Not awaited: without a connection Scio must open at once
  render()
} else {
  // The first visit of this device: the answer also names the language
  void Promise.race([checked, new Promise((resolve) => setTimeout(resolve, 1500))]).then(render)
}

