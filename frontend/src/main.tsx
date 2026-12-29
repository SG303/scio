import React from 'react'
import ReactDOM from 'react-dom/client'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import App from './App'
import { Toaster } from '@/components/Toaster'
import { ThemeProvider } from '@/lib/theme'
import { LectureEditorProvider } from '@/lib/lectureEditor'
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
  defaultOptions: {
    queries: {
      staleTime: 1000 * 60 * 5, // 5 minutes
      retry: 1,
    },
  },
})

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

