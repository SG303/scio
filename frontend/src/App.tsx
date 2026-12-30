import { useEffect } from 'react'
import { BrowserRouter as Router, Routes, Route, Link, Navigate } from 'react-router-dom'
import { useQueryClient } from '@tanstack/react-query'
import { ErrorBoundary } from '@/components/ErrorBoundary'
import { AppLayout } from '@/components/layout/AppLayout'
import { EmptyState } from '@/components/EmptyState'
import { textButtonClass } from '@/components/List'
import { LectureDock } from '@/components/lectures/LectureDock'
import { flushOfflineReviews, removeOldListCopies } from '@/lib/offlineQueue'
import { queryKeys } from '@/lib/constants'
import { t } from '@/lib/i18n'
import { useEntrance, useGate } from '@/lib/session'
import { SessionSheet } from '@/components/auth/SessionSheet'
import Entrance from '@/pages/Entrance'
import Dashboard from '@/pages/Dashboard'
import Documents from '@/pages/Documents'
import CreateTest from '@/pages/CreateTest'
import TakeTest from '@/pages/TakeTest'
import Results from '@/pages/Results'
import ModelsSettings from '@/pages/ModelsSettings'
import Settings from '@/pages/Settings'
import ProvidersSettings from '@/pages/ProvidersSettings'
import TestTemplates from '@/pages/TestTemplates'
import TestHistory from '@/pages/TestHistory'
import Stats from '@/pages/Stats'
import More from '@/pages/More'
import FlashcardDecks from '@/pages/flashcards/FlashcardDecks'
import CreateFlashcards from '@/pages/flashcards/CreateFlashcards'
import DeckDetail from '@/pages/flashcards/DeckDetail'
import StudySession from '@/pages/flashcards/StudySession'
import PracticeSession from '@/pages/flashcards/PracticeSession'
import SessionComplete from '@/pages/flashcards/SessionComplete'
import SubjectsPage from '@/pages/subjects/SubjectsPage'
import SubjectDetail from '@/pages/subjects/SubjectDetail'

function App() {
  const queryClient = useQueryClient()
  const entrance = useEntrance()
  const { resumed } = useGate()

  // Signed in again: load what could not be loaded meanwhile
  useEffect(() => {
    if (resumed === 0) return
    queryClient.invalidateQueries({
      predicate: ({ state }) => state.status === 'error' || state.isInvalidated,
    })
  }, [resumed, queryClient])

  // P6.4 fix: replay offline-queued reviews app-wide, not only while a study
  // session is open — otherwise ratings queued offline are never synced when
  // connectivity returns outside a session and due counts, dashboard and
  // streak stay stale. The singleton guard in flushOfflineReviews makes this
  // coexist with the mount flush inside StudySession.
  useEffect(() => {
    const flush = async () => {
      const synced = await flushOfflineReviews()
      if (synced > 0) {
        // fresh due counts everywhere they are displayed
        queryClient.invalidateQueries({ queryKey: queryKeys.flashcardDecks })
        queryClient.invalidateQueries({ queryKey: queryKeys.flashcardStats })
        queryClient.invalidateQueries({ queryKey: queryKeys.streak })
        queryClient.invalidateQueries({ queryKey: queryKeys.subjects })
        // prefix-matches every queryKeys.subject(id) detail query
        queryClient.invalidateQueries({ queryKey: ['subject'] })
      }
    }
    removeOldListCopies()
    void flush()
    window.addEventListener('online', flush)
    return () => window.removeEventListener('online', flush)
    // resumed, entrance: also after signing in
  }, [queryClient, resumed, entrance])

  if (entrance) return <Entrance page={entrance} />

  return (
    <ErrorBoundary>
      <Router>
        <AppLayout>
          <Routes>
            <Route path="/" element={<Dashboard />} />
            <Route path="/documents" element={<Documents />} />
            <Route path="/tests" element={<TestHistory />} />
            {/* Templates are managed in Settings; old links keep working */}
            <Route path="/templates" element={<Navigate to="/settings/templates" replace />} />
            <Route path="/stats" element={<Stats />} />
            <Route path="/more" element={<More />} />
            <Route path="/create" element={<CreateTest />} />
            <Route path="/test/:testId" element={<TakeTest />} />
            <Route path="/results/:testId" element={<Results />} />
            {/* The rows of the settings that open in place have an address, too */}
            <Route path="/settings/:open?" element={<Settings />} />
            <Route path="/settings/models" element={<ModelsSettings />} />
            <Route path="/settings/providers" element={<ProvidersSettings />} />
            <Route path="/settings/templates" element={<TestTemplates />} />
            {/* Subject Routes */}
            <Route path="/subjects" element={<SubjectsPage />} />
            <Route path="/subjects/:subjectId" element={<SubjectDetail />} />
            {/* Flashcard Routes */}
            <Route path="/flashcards" element={<FlashcardDecks />} />
            <Route path="/flashcards/create" element={<CreateFlashcards />} />
            <Route path="/flashcards/:deckId" element={<DeckDetail />} />
            <Route path="/flashcards/:deckId/study" element={<StudySession />} />
            <Route path="/flashcards/study" element={<StudySession />} />
            {/* Practice rounds: one or more decks, never change the schedule */}
            <Route path="/flashcards/practice" element={<PracticeSession />} />
            <Route path="/flashcards/session-complete" element={<SessionComplete />} />
            {/* P3.2: catch-all for unknown URLs instead of a blank page */}
            <Route
              path="*"
              element={
                <EmptyState
                  title={t.page.notFound}
                  description={t.page.notFoundText}
                  action={
                    <Link to="/" className={textButtonClass}>
                      {t.page.toStart}
                    </Link>
                  }
                />
              }
            />
          </Routes>
        </AppLayout>
        {/* Lecture editor: stays open across navigation */}
        <LectureDock />
        <SessionSheet />
      </Router>
    </ErrorBoundary>
  )
}

export default App

