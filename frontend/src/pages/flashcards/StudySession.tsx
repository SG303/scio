import { useState, useEffect, useRef } from 'react'
import { useParams, useNavigate, useSearchParams } from 'react-router-dom'
import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query'
import { ArrowLeft, CheckCircle2, CloudOff, History, Layers, Loader2, Target } from 'lucide-react'
import { Progress } from '@/components/ui/progress'
import { Button } from '@/components/ui/button'
import { EmptyState } from '@/components/EmptyState'
import { FlashcardStudy } from '@/components/flashcards/FlashcardStudy'
import { ExplanationPanel } from '@/components/flashcards/ExplanationPanel'
import { EditCardDialog, type CardContent } from '@/components/flashcards/EditCardDialog'
import { SignedOutBar } from '@/components/auth/SignedOutBar'
import { PendingReviewsNotice } from '@/components/flashcards/PendingReviewsNotice'
import { NeedsAttentionHint } from '@/components/flashcards/NeedsAttention'
import { PracticeDialog } from '@/components/flashcards/PracticeDialog'
import { useOnlineStatus } from '@/hooks/useOnlineStatus'
import { usePendingReviews } from '@/hooks/usePendingReviews'
import { flashcardsApi } from '@/services/api'
import { cn, parseApiDate } from '@/lib/utils'
import { formatNextReview } from '@/lib/intervals'
import { incompleteSessionQueryOptions, queryKeys, studyQueueQueryOptions } from '@/lib/constants'
import { ratingStyles } from '@/lib/studyColors'
import { parseStudyTarget, studyTargetApi, studyTargetKey, studyTargetPath } from '@/lib/studyTarget'
import { openCards, waitingRatings, type StudyList } from '@/lib/openCards'
import { showNext, studyCardKey, type StudyState } from '@/lib/sessionQueue'
import { withTimeLimit } from '@/lib/timeLimit'
import {
  canStartOfflineStudy,
  flushOfflineReviews,
  isNetworkError,
  isUnavailable,
  newClientReviewId,
  nextSeq,
  OfflineStorageError,
  readLog,
  readStudyList,
  reportLostRating,
  saveRating,
  storeStudyList,
  subscribePendingReviews,
  type RatingInput,
} from '@/lib/offlineQueue'

// P2.2: a review that failed to save — offered to the user with a retry
// button for exactly this card and rating.
type SaveError = {
  cardId: number
  rating: 1 | 2 | 3 | 4
  ratedAt: number
  timeTakenMs: number
  // server: it refused the rating; storage: it is unreachable or busy and the
  // browser could not keep the rating
  reason: 'server' | 'storage'
}

// P5.2: single source of truth for the rating → stats-key mapping
export type SessionStats = { again: number; hard: number; good: number; easy: number }

export function ratingStatsKey(rating: 1 | 2 | 3 | 4): keyof SessionStats {
  return rating === 1 ? 'again' : rating === 2 ? 'hard' : rating === 3 ? 'good' : 'easy'
}

// P2.2 (purity): the elapsed time is measured when a rating is clicked, but
// handleRate is handed to FlashcardStudy as a prop, so the analyzer must
// assume it can run during render — where Date.now() would be impure. The
// clock read lives in this module-level helper (outside render scope); what
// is measured is unchanged: Date.now() minus the card's start time.
const nowMs = (): number => Date.now()

/** Never negative: the server rejects that, and a device clock can jump back. */
const elapsedMs = (since: number): number => Math.max(0, nowMs() - since)

/** The open cards of a list right now, with every rating given so far. */
const openNow = (list: StudyList) => openCards(list, readLog(), nowMs())

export default function StudySession() {
  const { deckId: deckIdParam } = useParams<{ deckId: string }>()
  const [searchParams] = useSearchParams()
  // One deck (/flashcards/:deckId/study) or several mixed (/flashcards/study?decks=1,2)
  const target = parseStudyTarget(deckIdParam, searchParams.get('decks'))
  const targetKey = target ? studyTargetKey(target) : undefined
  const deckId = target?.kind === 'deck' ? String(target.deckId) : undefined
  const isMixed = target?.kind === 'mixed'
  const backPath = deckId ? `/flashcards/${deckId}` : '/flashcards'
  const backLabel = deckId ? 'Back to deck' : 'Back to decks'
  const navigate = useNavigate()
  const queryClient = useQueryClient()

  const [study, setStudy] = useState<StudyState | null>(null)
  const [sessionId, setSessionId] = useState<number | null>(null)
  const [pendingSessionId, setPendingSessionId] = useState<number | null>(null)
  const [showResumePrompt, setShowResumePrompt] = useState(false)
  const [cardsStudiedCount, setCardsStudiedCount] = useState(0)
  const [sessionStats, setSessionStats] = useState({
    again: 0,
    hard: 0,
    good: 0,
    easy: 0,
  })
  const [isTransitioning, setIsTransitioning] = useState(false)
  // P6.4: ratings are queued locally while offline
  const [isOffline, setIsOffline] = useState(false)
  const [saveError, setSaveError] = useState<SaveError | null>(null)
  const [exitFailed, setExitFailed] = useState(false)
  // P2.3: real interval of the last rated card (from ReviewResponse)
  const [nextReviewHint, setNextReviewHint] = useState<string | null>(null)
  // P2.3 (M3): started_at of a resumed session, used as the base for
  // total_time_ms instead of the page load time
  const [pendingStartedAt, setPendingStartedAt] = useState<string | null>(null)
  // P2.1/P2.2 (purity): the clocks start at 0 and are set in the mount effect
  // below — Date.now() must not run during render. Resuming overwrites
  // sessionStartTime with the session's real started_at (handleResume), a
  // fresh start keeps the mount time as the base.
  const sessionStartTime = useRef<number>(0)
  const cardStartTime = useRef<number>(0)
  // P2.2: once exit was requested, no further backend writes from this
  // component (M4) — handleRate must not go on after exit
  const exitRequestedRef = useRef(false)
  // One id for each time a card is shown, whatever rating is tried: an
  // attempt that seemed to fail may have reached the server, which then keeps
  // that one instead of storing a second rating
  const reviewIdRef = useRef<{ showing: string | null; id: string }>({ showing: null, id: '' })
  // A rating is being saved or the next card slides in
  const ratingRef = useRef(false)
  // No card was open and no rating waited: the session is over
  const finishedRef = useRef(false)
  usePendingReviews() // render again when a waiting rating is saved or discarded
  // P2.2: pending timeout must not fire after unmount
  const transitionTimeoutRef = useRef<ReturnType<typeof setTimeout> | null>(null)
  // Scrollable card area (short viewports): each new card starts at the top
  const cardAreaRef = useRef<HTMLDivElement>(null)
  // AI explanation panel: mounted for one card (keeps its chat while
  // closed), so moving to the next card drops it
  const [panelCardId, setPanelCardId] = useState<number | null>(null)
  const [panelOpen, setPanelOpen] = useState(false)
  // Card being edited, and edits saved during this session (the cached
  // study queue still holds the old text)
  const [editingCardId, setEditingCardId] = useState<number | null>(null)
  const [cardEdits, setCardEdits] = useState<Record<number, CardContent>>({})
  // "All caught up": practise anyway (read-only round)
  const [showPracticeDialog, setShowPracticeDialog] = useState(false)
  const online = useOnlineStatus()

  // Clean up pending timeouts on unmount
  const isOpenRef = useRef(true)
  useEffect(() => {
    isOpenRef.current = true
    return () => {
      isOpenRef.current = false
      if (transitionTimeoutRef.current) {
        clearTimeout(transitionTimeoutRef.current)
      }
    }
  }, [])

  // P2.1/P2.2 (purity): set the study clocks after mount instead of during
  // render. User interaction (rating, resume, exit) is impossible before
  // effects run, so the measured times are unchanged.
  useEffect(() => {
    sessionStartTime.current = Date.now()
    cardStartTime.current = Date.now()
  }, [])

  const currentKey = study ? studyCardKey(study) : null
  useEffect(() => {
    cardAreaRef.current?.scrollTo({ top: 0 })
    cardStartTime.current = Date.now()
  }, [currentKey])

  // Check for incomplete session.
  // P2.1: isLoading is exposed — a new session must never start while this
  // check is still loading (that race created ghost sessions and conflicting
  // resume prompts).
  const list = targetKey ? readStudyList(targetKey) : null
  // How to study is decided: a session starts, is resumed, or it goes without
  // one. Only ever set, never taken back.
  const [decisionMade, setDecisionMade] = useState(false)
  const [startedOffline, setStartedOffline] = useState(false)
  const {
    data: incompleteSession,
    isLoading: sessionChecking,
    error: incompleteSessionError,
  } = useQuery({
    ...incompleteSessionQueryOptions,
    queryKey: queryKeys.incompleteSession(targetKey),
    queryFn: () => studyTargetApi.incompleteSession(target!),
    // Asked until it is decided how to study. A later answer, e.g. when the
    // user comes back to the tab, must not interrupt a running session.
    enabled: !!target && !decisionMade,
  })

  // P2.1: StrictMode guards — the decision effect and the render-time state
  // adjustments below run twice in dev, and a session must only ever be
  // started (or prompted for) once per visit. decisionMade is state because
  // the offline-start and resume adjustments read it during render;
  // startAttempted stays a ref — it is only touched here in the effect.
  const startAttempted = useRef(false)

  // Start session (P2.1: declared before the decision effect that calls it —
  // P2.2 immutability). mutate is referentially stable in TanStack Query v5,
  // so the destructured function is the dependency the decision effect needs.
  const startSessionMutation = useMutation({
    networkMode: 'always',
    mutationFn: () => studyTargetApi.startSession(target!),
    onMutate: () => setDecisionMade(true),
    onSuccess: (session) => {
      setSessionId(session.id)
    },
  })
  const { mutate: startSession } = startSessionMutation

  // P2.1/P2.2: the offline start and the resume prompt both derive from the
  // incomplete-session check. They are adjusted during render with the
  // React-docs "adjust state when props change" pattern instead of a
  // setState-in-effect cascade. Everything below stays one-shot via the
  // decisionMade guard, exactly as in the former effect.

  // P6.4: a real network error plus a stored list is enough to study
  // offline — no server session id in this mode, waiting ratings sync when
  // connectivity returns. While the check is still loading there is no
  // error yet, so sessionChecking needs no explicit guard here.
  if (
    canStartOfflineStudy(incompleteSessionError, list)
    && !decisionMade
    && !sessionId
    && !pendingSessionId
  ) {
    setDecisionMade(true)
    setStartedOffline(true)
    setIsOffline(isNetworkError(incompleteSessionError))
  }

  // P2.1: only after the check resolved — resume prompt data is applied once
  // per incompleteSession result; showResumePrompt terminates the adjustment.
  if (
    !sessionChecking
    && incompleteSession
    && incompleteSession.has_incomplete_session
    && !sessionId
    && !pendingSessionId
    && !decisionMade
    && !showResumePrompt
  ) {
    setPendingSessionId(incompleteSession.session_id || null)
    setPendingStartedAt(incompleteSession.started_at ?? null)
    setCardsStudiedCount(incompleteSession.cards_studied_count || 0)
    setShowResumePrompt(true)
  }

  // P2.1: auto-start a fresh session — only after the check resolved and
  // neither an offline start (render adjustment above) nor a resume is
  // pending. has_incomplete_session means the render adjustment above owns
  // the decision. startAttempted keeps StrictMode's double effect invocation
  // from starting two sessions.
  useEffect(() => {
    if (sessionChecking) return
    if (sessionId || pendingSessionId || decisionMade) return
    if (!incompleteSession) return
    if (incompleteSession.has_incomplete_session) return
    if (!startAttempted.current) {
      startAttempted.current = true
      startSession()
    }
  }, [
    decisionMade,
    incompleteSession,
    pendingSessionId,
    sessionChecking,
    sessionId,
    startSession,
  ])

  // Fetch the study list; the page then works with the stored one
  const {
    data: loadedList,
    isLoading,
    error,
  } = useQuery({
    ...studyQueueQueryOptions,
    queryKey: queryKeys.studyQueue(targetKey, sessionId),
    queryFn: async () => {
      const seq = nextSeq() // before the request, see lib/openCards.ts
      const { cards } = await studyTargetApi.studyQueue(target!, sessionId || undefined)
      return { stored: storeStudyList(targetKey!, cards, seq) }
    },
    enabled: !!target && !!sessionId,
  })

  // Just loaded, or the server is unreachable and an earlier one is stored
  const listReady =
    list !== null
    && (loadedList !== undefined || startedOffline || isUnavailable(error))

  if (listReady && study === null) {
    setStudy(showNext(null, openNow(list)))
  }

  // A rating was saved, discarded or given in another tab: the number of open
  // cards changes, and a card can be open again when none was left
  useEffect(() => {
    if (!targetKey) return
    return subscribePendingReviews(() => {
      const current = readStudyList(targetKey)
      if (!current || ratingRef.current || finishedRef.current) return
      const open = openNow(current)
      setStudy((state) => {
        if (!state) return state
        if (state.current) return { ...state, remaining: Math.max(1, open.count) }
        return open.next ? showNext(state, open) : state
      })
    })
  }, [targetKey])

  // Fetch deck info for title
  const { data: deck } = useQuery({
    queryKey: queryKeys.flashcardDeck(deckId),
    queryFn: () => flashcardsApi.getDeck(parseInt(deckId!)),
    enabled: !!deckId,
  })
  // Mixed session: the title lists the selected decks
  const { data: allDecks } = useQuery({
    queryKey: queryKeys.flashcardDecks,
    queryFn: flashcardsApi.listDecks,
    enabled: isMixed,
  })
  const sessionTitle = target?.kind === 'mixed'
    ? allDecks
        ?.filter((d) => target.deckIds.includes(d.id))
        .map((d) => d.title)
        .join(' + ') || 'Mixed session'
    : deck?.title || 'Study Session'

  // Submit review mutation
  const reviewMutation = useMutation({
    // Also without a connection: the rating then waits on this device
    networkMode: 'always',
    mutationFn: (input: RatingInput) => saveRating(input),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: queryKeys.flashcardDecks })
      // The streak counts every rating from the review log
      queryClient.invalidateQueries({ queryKey: queryKeys.streak })
    },
  })

  // Complete session mutation; only endSession below uses it
  const completeSessionMutation = useMutation({
    networkMode: 'always',
    mutationFn: ({ sessionId, totalTimeMs }: { sessionId: number; totalTimeMs: number }) =>
      withTimeLimit((signal) => flashcardsApi.completeSession(sessionId, totalTimeMs, signal)),
    onSuccess: () => {
      // P3.2: after a session ends, the deck's due counts and the global
      // stats must be fresh — the session end is the single moment where
      // these views change, so invalidate here instead of on every rating
      const studiedDeckIds = target?.kind === 'mixed' ? target.deckIds : [deckId]
      for (const id of studiedDeckIds) {
        queryClient.invalidateQueries({ queryKey: queryKeys.flashcardDeck(id) })
      }
      queryClient.invalidateQueries({ queryKey: queryKeys.flashcardStats })
      queryClient.invalidateQueries({ queryKey: queryKeys.flashcardDecks })
      queryClient.invalidateQueries({ queryKey: queryKeys.streak })
    },
  })

  // The one place that ends a session. It stays open while ratings wait for
  // it, so they still count in it; it can be resumed that day.
  const endSession = async (id: number, totalTimeMs: number, ofList: StudyList | null) => {
    if (waitingRatings(id, ofList, readLog()) > 0) return
    await completeSessionMutation.mutateAsync({ sessionId: id, totalTimeMs })
  }

  // Handle resume
  const handleResume = () => {
    setDecisionMade(true)
    if (pendingSessionId) {
      // P2.3 (M3): base total_time_ms on the session's real start, not on
      // when this page happened to load
      if (pendingStartedAt) {
        const startedAtMs = parseApiDate(pendingStartedAt).getTime()
        if (Number.isFinite(startedAtMs)) {
          // The server's clock can be ahead of this device
          sessionStartTime.current = Math.min(startedAtMs, Date.now())
        }
      }
      setSessionId(pendingSessionId)
      setShowResumePrompt(false)
      setPendingSessionId(null)
      setPendingStartedAt(null)
    }
  }

  // Handle start fresh.
  // P2.1: the old session must be completed before a new one starts,
  // otherwise it lingers as an incomplete ghost session forever.
  const handleStartFresh = async () => {
    setDecisionMade(true)
    setShowResumePrompt(false)
    if (pendingSessionId) {
      try {
        await endSession(pendingSessionId, 0, null)
      } catch {
        // Still start fresh — completing the old session is best-effort here
        console.error('Failed to complete old session before starting fresh')
      }
    }
    setPendingSessionId(null)
    setPendingStartedAt(null)
    startSession()
  }

  // Handle rating.
  // P2.2: a failed save must not freeze the session — the card becomes
  // interactive again and an inline retry banner appears instead.
  const handleRate = async (rating: 1 | 2 | 3 | 4) => {
    const card = study?.current?.card
    if (!study || !card || isTransitioning) return
    if (exitRequestedRef.current) return // M4: no writes after exit

    if (reviewIdRef.current.showing !== currentKey) {
      reviewIdRef.current = { showing: currentKey, id: newClientReviewId() }
    }
    const clientReviewId = reviewIdRef.current.id
    // A retry of a failed save (button or same rating again) keeps its time
    // and timing
    const retry = saveError?.cardId === card.id && saveError.rating === rating ? saveError : null
    const ratedAt = retry?.ratedAt ?? nowMs()
    const timeTakenMs = retry?.timeTakenMs ?? Math.max(0, ratedAt - cardStartTime.current)

    // Start transition animation
    setIsTransitioning(true)
    ratingRef.current = true

    // What the server answered: it may already have another rating
    let counted = rating
    try {
      const outcome = await reviewMutation.mutateAsync({
        cardId: card.id,
        rating,
        timeTakenMs,
        sessionId: sessionId ?? null,
        clientReviewId,
        ratedAt,
      })
      if (outcome.status === 'saved') {
        const { response } = outcome
        counted = response.rating as typeof rating
        // P2.3: show the real interval for this card after rating
        setNextReviewHint(
          formatNextReview(response.new_state, response.next_review_at, response.interval_days, nowMs()),
        )
        setIsOffline(false)
      } else {
        // P6.4: it waits on this device and is sent in order later
        setIsOffline(outcome.offline)
        setNextReviewHint(null)
      }
    } catch (err) {
      // The page was left meanwhile: nobody would see the banner
      if (!isOpenRef.current) {
        reportLostRating()
        return
      }
      // Not saved — unfreeze the card and offer a retry for exactly this
      // card; the rating is only counted once it was actually saved
      ratingRef.current = false
      setIsTransitioning(false)
      setSaveError({
        cardId: card.id,
        rating,
        ratedAt,
        timeTakenMs,
        reason: err instanceof OfflineStorageError ? 'storage' : 'server',
      })
      return
    }

    setSaveError(null)
    setSessionStats((prev) => ({
      ...prev,
      [ratingStatsKey(counted)]: prev[ratingStatsKey(counted)] + 1,
    }))

    // Wait for exit animation to complete (P2.2: tracked so it can be
    // cleaned up on unmount)
    await new Promise<void>((resolve) => {
      transitionTimeoutRef.current = setTimeout(resolve, 500)
    })
    ratingRef.current = false

    // Also if the user tapped Exit meanwhile: leaving can still fail
    setStudy(showNext({ ...study, reviewsDone: study.reviewsDone + 1 }, openNow(readStudyList(targetKey!)!)))
    // The explanation shows the answer: never open on the next card,
    // even when it is the same card again
    setPanelOpen(false)
    // Reset transition state after a brief delay for enter animation
    transitionTimeoutRef.current = setTimeout(() => setIsTransitioning(false), 50)
  }

  // P2.2: retry the failed review — resends the same card and rating
  const handleRetrySave = () => {
    if (!saveError) return
    handleRate(saveError.rating)
  }

  // Handle exit — P2.1: always close the session, even if no card was rated
  // (a session with 0 ratings must not survive as an incomplete ghost).
  // P2.2: if the server refuses, that is surfaced instead of silently doing
  // nothing (M4). Without a connection, or while ratings wait, just leave.
  const handleExit = async () => {
    if (exitRequestedRef.current) return
    exitRequestedRef.current = true
    if (sessionId) {
      try {
        await endSession(sessionId, elapsedMs(sessionStartTime.current), list)
      } catch (err) {
        if (!isUnavailable(err)) {
          // Ratings are already saved per card — let the user decide whether
          // to retry closing the session or leave anyway
          exitRequestedRef.current = false
          setExitFailed(true)
          return
        }
      }
    }
    navigate(backPath)
  }

  // No card is open. While ratings wait, the session waits with them: they
  // can still be sent, or discarded, which opens their cards again.
  const outOfCards = study !== null && study.current === null
  const waiting = outOfCards ? waitingRatings(sessionId, list, readLog()) : 0
  const finishing = outOfCards && waiting === 0 && study.reviewsDone > 0

  const finish = async (reviewsDone: number) => {
    const totalTimeMs = elapsedMs(sessionStartTime.current)
    if (sessionId) {
      try {
        await endSession(sessionId, totalTimeMs, list)
      } catch {
        // Ratings are saved per card; the session stays resumable via
        // the incomplete-session handling from P2.1 — go on anyway
        console.error('Failed to complete session after last rating')
      }
    }
    // Nothing was open from the start: "All caught up" stays
    if (reviewsDone === 0) return

    // P4.4: navigate with the session ID so the completion screen survives
    // a refresh (it loads its data from the backend instead of state).
    // After an offline start there is no session id — the completion screen
    // then renders the summary from the navigation state passed below.
    navigate(
      sessionId != null
        ? `/flashcards/session-complete?session=${sessionId}`
        : '/flashcards/session-complete',
      {
        state: {
          deckId: deckId ? parseInt(deckId) : undefined,
          deckTitle: sessionTitle,
          studyPath: target ? studyTargetPath(target) : undefined,
          cardsReviewed: reviewsDone,
          stats: sessionStats,
          totalTimeMs,
        },
      },
    )
  }
  useEffect(() => {
    if (!outOfCards || waiting > 0 || finishedRef.current || exitRequestedRef.current) return
    finishedRef.current = true
    void finish(study.reviewsDone)
  })

  // P6.4: send the waiting ratings when the connection is back
  useEffect(() => {
    const flush = async () => {
      const synced = await flushOfflineReviews()
      if (synced > 0) {
        // Replayed ratings change due counts and count for the streak
        queryClient.invalidateQueries({ queryKey: queryKeys.flashcardDecks })
        queryClient.invalidateQueries({ queryKey: queryKeys.streak })
      }
    }
    void flush()
    window.addEventListener('online', flush)
    return () => window.removeEventListener('online', flush)
  }, [queryClient])

  // P4.1: Esc exits the session — active only while a queue is loaded.
  // Re-subscribed each render so it always closes over the current handlers.
  useEffect(() => {
    const shownCardId = study?.current?.card.id
    if (shownCardId === undefined) return
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== 'Escape') return
      // The edit dialog closes itself; an open explanation closes first
      if (editingCardId !== null) return
      e.preventDefault()
      if (panelOpen && panelCardId === shownCardId) {
        setPanelOpen(false)
        return
      }
      handleExit()
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  })

  // The URL names no deck (or fewer than two for a mixed session)
  if (!target) {
    return (
      <div className="fixed inset-0 bg-background z-50 flex flex-col items-center justify-center p-4">
        <EmptyState
          icon={Layers}
          title="No decks selected"
          description="Select at least two decks in the deck list to study them together."
          className="border-0"
          action={
            <Button variant="outline" onClick={() => navigate('/flashcards')}>
              <ArrowLeft className="h-4 w-4 mr-2" />
              Back to decks
            </Button>
          }
        />
      </div>
    )
  }

  // Resume prompt
  if (showResumePrompt) {
    return (
      <div className="fixed inset-0 bg-background z-50 flex flex-col items-center justify-center p-4 text-center">
        <div className="mb-4 flex h-10 w-10 items-center justify-center rounded-lg border bg-card">
          <History className="h-5 w-5 text-muted-foreground" />
        </div>
        <h2 className="text-xl font-semibold tracking-tight">Continue your study session?</h2>
        <p className="mt-1 text-sm text-muted-foreground">
          You studied {cardsStudiedCount} card{cardsStudiedCount !== 1 ? 's' : ''} earlier today.
        </p>
        <div className="mt-6 flex flex-wrap justify-center gap-2">
          <Button variant="outline" onClick={handleStartFresh}>
            Start Fresh
          </Button>
          <Button onClick={handleResume}>
            Continue Session
          </Button>
        </div>
      </div>
    )
  }

  // P2.1: spinner while checking for an incomplete session or starting a new
  // one — previously the error screen briefly flashed during this phase.
  // A failed session start must surface as an error, not an endless spinner.
  const startFailed = startSessionMutation.isError

  if (
    (!decisionMade && !incompleteSessionError)
    || (decisionMade && !sessionId && !startedOffline && !startFailed)
    || isLoading
  ) {
    return (
      <div className="fixed inset-0 bg-background z-50 flex items-center justify-center">
        <Loader2 className="h-8 w-8 animate-spin text-muted-foreground" />
      </div>
    )
  }

  if (
    (error && !listReady)
    || (!decisionMade && incompleteSessionError)
    || startFailed
    || !listReady
  ) {
    return (
      <div className="fixed inset-0 bg-background z-50 flex flex-col items-center justify-center p-4 text-center">
        <div className="mb-4 flex h-10 w-10 items-center justify-center rounded-lg border border-destructive/30 bg-destructive/10">
          <CloudOff className="h-5 w-5 text-destructive" />
        </div>
        <h2 className="text-xl font-semibold tracking-tight">Failed to load study session</h2>
        <p className="mt-1 max-w-sm text-sm text-muted-foreground">
          Go back and try again.
        </p>
        <Button variant="outline" className="mt-6" onClick={() => navigate(backPath)}>
          <ArrowLeft className="h-4 w-4 mr-2" />
          {backLabel}
        </Button>
      </div>
    )
  }

  // Set during this render pass (startStudy above); React re-renders at once
  // finishing: the last rating is saved, the summary comes next
  if (!study || finishing) {
    return (
      <div className="fixed inset-0 bg-background z-50 flex items-center justify-center">
        <Loader2 className="h-8 w-8 animate-spin text-muted-foreground" />
      </div>
    )
  }

  if (!study.current && waiting > 0) {
    return (
      <div className="fixed inset-0 bg-background z-50 flex flex-col items-center justify-center p-4">
        <EmptyState
          icon={CloudOff}
          title="Ratings still to be saved"
          description="You rated every card here, but some ratings have not reached the server yet. They stay on this device until they are sent."
          className="border-0 pb-6"
        />
        <PendingReviewsNotice className="w-full max-w-lg" />
        <Button variant="outline" className="mt-6" onClick={() => navigate(backPath)}>
          <ArrowLeft className="h-4 w-4 mr-2" />
          {backLabel}
        </Button>
      </div>
    )
  }

  if (!study.current) {
    return (
      <div className="fixed inset-0 bg-background z-50 flex flex-col items-center justify-center p-4">
        <EmptyState
          icon={CheckCircle2}
          title="All caught up"
          description="No cards are due for review right now. Check back later, or practice without changing your schedule."
          className="border-0"
          action={
            <div className="flex flex-wrap justify-center gap-2">
              <Button variant="outline" onClick={() => navigate(backPath)}>
                <ArrowLeft className="h-4 w-4 mr-2" />
                {backLabel}
              </Button>
              {online && (
                <Button onClick={() => setShowPracticeDialog(true)}>
                  <Target className="h-4 w-4 mr-2" />
                  Practice anyway
                </Button>
              )}
            </div>
          }
        />
        <PracticeDialog
          deckIds={target.kind === 'deck' ? [target.deckId] : target.deckIds}
          open={showPracticeDialog}
          onOpenChange={setShowPracticeDialog}
        />
      </div>
    )
  }

  const { current } = study
  const card = { ...current.card, ...cardEdits[current.card.id] }
  const toolsDisabled = isOffline || !online
  const panelVisible = panelOpen && panelCardId === card.id
  const toggleExplanation = () => {
    if (panelVisible) {
      setPanelOpen(false)
    } else {
      setPanelCardId(card.id)
      setPanelOpen(true)
    }
  }
  // Reviews, not cards: a learning card can come back several times
  const { remaining } = study
  const progress = (study.reviewsDone / (study.reviewsDone + remaining)) * 100

  return (
    <div className="fixed inset-0 bg-background z-50 flex flex-col">
      {/* Header - Compact */}
      <header className="grid grid-cols-[1fr_auto_1fr] items-center gap-3 px-2 py-2 sm:px-4 border-b">
        <Button
          variant="ghost"
          size="sm"
          onClick={handleExit}
          className="justify-self-start text-muted-foreground hover:text-foreground"
          aria-label="Exit session"
        >
          <ArrowLeft className="h-4 w-4 sm:mr-2" />
          <span className="hidden sm:inline">Exit</span>
          <kbd className="ml-2 hidden rounded border bg-muted px-1 font-mono text-[11px] font-normal sm:inline">Esc</kbd>
        </Button>
        <h1 className="max-w-[40vw] truncate text-sm font-medium sm:max-w-xs">
          {sessionTitle}
        </h1>

        <div className="justify-self-end flex items-center gap-3 pr-2 text-sm text-muted-foreground">
          {isOffline && (
            <span
              className="flex items-center gap-1.5 text-xs font-medium text-warning"
              title="Ratings are saved locally and synced once you're back online"
            >
              <CloudOff className="h-3.5 w-3.5" />
              <span className="hidden sm:inline">Offline — saved locally</span>
            </span>
          )}
          <span className="tabular-nums" title={`${study.reviewsDone} reviewed in this session`}>
            <span className="hidden sm:inline">{study.reviewsDone} reviewed · </span>
            <span className="font-medium text-foreground">{remaining}</span> left
          </span>
        </div>
      </header>

      {/* Progress Bar */}
      <Progress value={progress} className="h-1 rounded-none" />

      {/* P2.2: exit could not be saved — visible error instead of a silent
          no-op; the user decides between retry and leaving anyway */}
      {exitFailed && (
        <div
          className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3 m-4 rounded-lg border border-destructive/50 bg-destructive/5 px-4 py-3 text-sm text-destructive"
          role="alert"
        >
          <span>Could not save your session. Your reviewed cards are already saved.</span>
          <div className="flex gap-2 shrink-0">
            <Button size="sm" onClick={() => { setExitFailed(false); handleExit() }}>
              Try again
            </Button>
            <Button size="sm" variant="outline" onClick={() => navigate(backPath)}>
              Exit anyway
            </Button>
          </div>
        </div>
      )}

      <SignedOutBar />

      {/* Ratings kept on this device; while offline the header says so */}
      {!isOffline && <PendingReviewsNotice className="mx-4 mt-4" />}
      {loadedList?.stored === false && (
        <p className="px-4 pt-2 text-center text-xs text-muted-foreground">
          This browser could not store the cards, so this session cannot continue offline.
        </p>
      )}

      {/* P2.3: real SM-2 interval of the last rated card */}
      {nextReviewHint && (
        <p className="text-center text-xs text-muted-foreground py-1.5 border-b">
          Previous card: see again in {nextReviewHint}
        </p>
      )}

      <div className="flex flex-1 min-h-0">
        {/* Card Area - Takes remaining space; scrolls on short viewports
            (phone landscape) so the rating row stays reachable */}
        <div
          ref={cardAreaRef}
          className="flex-1 min-w-0 min-h-0 flex flex-col items-center p-4 sm:p-8 overflow-x-hidden overflow-y-auto"
        >
          <div className="my-auto flex w-full flex-col items-center">
            {/* P2.2: inline retry banner for a failed review save */}
            {saveError && (
              <div
                className="mb-4 w-full max-w-2xl rounded-lg border border-destructive/50 bg-destructive/5 px-4 py-3 text-sm text-destructive flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3"
                role="alert"
              >
                <span>
                  {saveError.reason === 'storage'
                    ? 'Your rating was not saved: the server is unreachable and this browser could not store it. Free up browser storage or reconnect, then try again.'
                    : 'Save failed — your rating was not saved.'}
                </span>
                <Button size="sm" onClick={handleRetrySave} className="shrink-0">
                  Try again
                </Button>
              </div>
            )}
            <div
              className={cn(
                'w-full transition-all duration-500 ease-in-out',
                isTransitioning
                  ? 'opacity-0 translate-x-[-100px] scale-95'
                  : 'opacity-100 translate-x-0 scale-100'
              )}
            >
              {/* Learn ahead: only learning cards are left, shown a few
                  minutes before they are due */}
              {current.early && (
                <p className="mx-auto mb-3 w-fit rounded-full border bg-card px-2.5 py-1 text-xs text-muted-foreground">
                  Early – due again in a few minutes
                </p>
              )}
              {/* Problem card: a hint only, editing stays on the card */}
              {card.needs_attention && <NeedsAttentionHint lapses={card.lapses ?? 0} />}
              {/* Mixed session: which deck this card belongs to */}
              {card.deck_title && (
                <p className="mx-auto mb-3 flex w-fit max-w-full items-center gap-1.5 rounded-full border bg-card px-2.5 py-1 text-xs text-muted-foreground">
                  <Layers className="h-3.5 w-3.5 shrink-0" aria-hidden />
                  <span className="truncate">{card.deck_title}</span>
                </p>
              )}
              <FlashcardStudy
                key={currentKey}
                card={card}
                onRate={handleRate}
                isSubmitting={reviewMutation.isPending || isTransitioning}
                onExplain={toggleExplanation}
                onEdit={() => setEditingCardId(card.id)}
                explainOpen={panelVisible}
                toolsDisabled={toolsDisabled}
              />
            </div>
          </div>
        </div>

        {/* AI explanation: side panel from md up, bottom sheet on phones */}
        {panelCardId === card.id && (
          <ExplanationPanel
            key={card.id}
            cardId={card.id}
            open={panelOpen}
            disabled={toolsDisabled}
            onClose={() => setPanelOpen(false)}
          />
        )}
      </div>

      {editingCardId === card.id && (
        <EditCardDialog
          cardId={card.id}
          initial={{ front: card.front, back: card.back }}
          onClose={() => setEditingCardId(null)}
          onSaved={(content) => {
            setCardEdits((prev) => ({ ...prev, [card.id]: content }))
            setEditingCardId(null)
            // The stored explanation was deleted with the edit; the next
            // Explain asks for a new one
            if (panelCardId === card.id) setPanelCardId(null)
          }}
        />
      )}

      {/* Mini stats footer */}
      <div className="flex justify-center gap-5 sm:gap-6 py-3 border-t text-xs text-muted-foreground">
        {ratingStyles.map((style) => (
          <span key={style.key} className="flex items-center gap-1.5">
            <span
              className={cn(
                'h-1.5 w-1.5 rounded-full',
                sessionStats[style.key] > 0 ? style.fill : 'bg-border'
              )}
              aria-hidden
            />
            {style.label}
            <span
              className={cn(
                'tabular-nums font-medium',
                sessionStats[style.key] > 0 ? 'text-foreground' : 'text-muted-foreground'
              )}
            >
              {sessionStats[style.key]}
            </span>
          </span>
        ))}
      </div>
    </div>
  )
}
