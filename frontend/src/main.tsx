import React from 'react'
import ReactDOM from 'react-dom/client'
import { QueryCache, QueryClient, QueryClientProvider } from '@tanstack/react-query'
import App from './App'
import { Toaster } from '@/components/Toaster'
import { ThemeProvider } from '@/lib/theme'
import { LectureEditorProvider } from '@/lib/lectureEditor'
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

// Not awaited: without a connection Scio must open at once
void gate.check()

ReactDOM.createRoot(document.getElementById('root')!).render(
  <React.StrictMode>
    <ThemeProvider>
      <QueryClientProvider client={queryClient}>
        <LectureEditorProvider>
          <App />
        </LectureEditorProvider>
        {/* P3.1: global toast notifications for failed backend calls */}
        <Toaster />
      </QueryClientProvider>
    </ThemeProvider>
  </React.StrictMode>,
)

