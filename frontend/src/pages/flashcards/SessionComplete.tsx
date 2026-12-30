import { useEffect } from 'react'
import { useLocation, useNavigate, Link, useSearchParams } from 'react-router-dom'
import { useQuery } from '@tanstack/react-query'
import { Button } from '@/components/ui/button'
import { QueryState } from '@/components/QueryState'
import { RatingBreakdown } from '@/components/flashcards/RatingBreakdown'
import { textButtonClass } from '@/components/List'
import { EmptyState } from '@/components/EmptyState'
import { flashcardsApi, ApiError } from '@/services/api'
import { queryKeys } from '@/lib/constants'
import { t } from '@/lib/i18n'
import { mixedStudyPath } from '@/lib/studyTarget'

interface LocationState {
  deckId?: number
  deckTitle?: string
  // Where "Study More" leads (also set for mixed sessions)
  studyPath?: string
  // Full offline summary: StudySession passes these when no server session
  // exists (offline mode), so the screen renders without a backend call
  cardsReviewed?: number
  stats?: { again: number; hard: number; good: number; easy: number }
  totalTimeMs?: number
}

/**
 * P4.4: the completion screen survives a refresh — the session is loaded
 * from the backend via the `?session=<id>` search parameter. Without a
 * valid session id (offline completion) the summary comes from the
 * navigation state instead.
 */
export default function SessionComplete() {
  const [searchParams] = useSearchParams()
  const location = useLocation()
  const navigate = useNavigate()
  const state = location.state as LocationState | null

  const sessionId = searchParams.get('session')
  // A missing or invalid (NaN) session param behaves like "no session":
  // the query must not fire with NaN (it would 422), and with navigation
  // state the offline summary can still be rendered
  const parsedSessionId = sessionId !== null ? parseInt(sessionId, 10) : NaN
  const sessionIdNum = Number.isFinite(parsedSessionId) ? parsedSessionId : null

  const {
    data: session,
    isLoading: sessionLoading,
    error: sessionError,
  } = useQuery({
    queryKey: ['flashcard-session', sessionIdNum],
    queryFn: () => flashcardsApi.getSession(sessionIdNum!),
    enabled: sessionIdNum !== null,
    retry: false,
  })

  // Fallback deck title from the navigation state, else fetch via deck query
  const deckId = session?.deck_id ?? state?.deckId ?? null
  const {
    data: deck,
    isLoading: deckLoading,
  } = useQuery({
    queryKey: queryKeys.flashcardDeck(deckId ?? undefined),
    queryFn: () => flashcardsApi.getDeck(deckId!),
    enabled: deckId !== null && !state?.deckTitle,
    retry: false,
  })

  // No session ID and no state: nothing to show here
  useEffect(() => {
    if (sessionIdNum === null && !state) {
      navigate('/flashcards', { replace: true })
    }
  }, [sessionIdNum, state, navigate])

  if (sessionIdNum === null && !state) {
    return null // redirecting to /flashcards
  }

  const waitingForDeck = deckId !== null && !state?.deckTitle && deckLoading
  // Loading only blocks when the summary must come from the backend —
  // with a state summary it renders immediately
  if ((sessionLoading && !state) || waitingForDeck) {
    return <QueryState loading />
  }

  // Error only when neither the backend data nor a state summary exists —
  // an offline completion arrives without a session id but with state
  if (sessionIdNum !== null && (sessionError || !session) && !state) {
    // A session that no longer exists is a not-found state, not a
    // connection problem
    if (sessionError instanceof ApiError && sessionError.status === 404) {
      return (
        <EmptyState
          title={t.summary.notFound}
          description={t.summary.notFoundText}
          action={
            <Link to="/flashcards" className={textButtonClass}>
              {t.summary.allDecks}
            </Link>
          }
        />
      )
    }
    return (
      <QueryState
        error={sessionError}
        onRetry={() => navigate('/flashcards')}
      />
    )
  }

  const deckTitle = state?.deckTitle ?? deck?.title ?? t.study.title
  const studyMorePath = deckId !== null
    ? `/flashcards/${deckId}/study`
    : session?.deck_ids
      ? mixedStudyPath(session.deck_ids)
      : state?.studyPath
  const cardsReviewed = session?.cards_reviewed ?? state?.cardsReviewed ?? 0
  const stats = session
    ? {
        again: session.cards_again,
        hard: session.cards_hard,
        good: session.cards_good,
        easy: session.cards_easy,
      }
    : state?.stats ?? { again: 0, hard: 0, good: 0, easy: 0 }
  const totalTimeMs = session?.total_time_ms ?? state?.totalTimeMs ?? 0

  // Calculate time
  const totalSeconds = Math.round(totalTimeMs / 1000)
  const minutes = Math.floor(totalSeconds / 60)
  const seconds = totalSeconds % 60

  // Reviews per minute
  const cardsPerMinute = totalSeconds > 0 ? (cardsReviewed / (totalSeconds / 60)).toFixed(1) : '0'

  // Success rate: every answer you knew (Hard, Good, Easy) out of all
  // ratings — Hard is a correct answer, only Again is a miss
  const successRate = cardsReviewed > 0
    ? Math.round(((stats.hard + stats.good + stats.easy) / cardsReviewed) * 100)
    : 0

  return (
    <div className="max-w-lg">
      <h1 className="text-[1.75rem] font-semibold">{t.summary.title}</h1>
      <p className="mt-2 text-muted-foreground">{deckTitle}</p>
      {/* Reviews: a card in learning can count several times */}
      <p className="mt-9 flex flex-wrap items-baseline gap-x-4 gap-y-1">
        <span className="text-[7rem] font-semibold leading-[0.9] tracking-[-0.07em] text-brand">
          {cardsReviewed}
        </span>
        <span className="text-xl text-muted-foreground">{t.summary.reviewed(cardsReviewed)}</span>
      </p>
      <p className="mt-5 text-muted-foreground">
        {t.summary.time(t.summary.minutes(minutes, seconds), successRate)}, {t.summary.perMinute(cardsPerMinute)}
      </p>
      <RatingBreakdown stats={stats} className="mt-8" />
      <div className="mt-10 flex flex-wrap items-center gap-x-5 gap-y-2">
        <Button asChild>
          <Link to="/">{t.nav.home}</Link>
        </Button>
        {studyMorePath && (
          <Link to={studyMorePath} className={textButtonClass}>
            {t.summary.studyMore}
          </Link>
        )}
        <Link to="/flashcards" className={textButtonClass}>
          {t.summary.allDecks}
        </Link>
      </div>
    </div>
  )
}
