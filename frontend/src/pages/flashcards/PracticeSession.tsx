import { useEffect, useRef, useState } from 'react'
import { useNavigate, useSearchParams } from 'react-router-dom'
import { useQuery } from '@tanstack/react-query'
import { ArrowLeft, CheckCircle2, CloudOff, Info, Layers, Loader2, Pencil, RotateCcw, SearchX } from 'lucide-react'
import { SignedOutBar } from '@/components/auth/SignedOutBar'
import { Progress } from '@/components/ui/progress'
import { Button } from '@/components/ui/button'
import { EmptyState } from '@/components/EmptyState'
import { FlashcardStudy } from '@/components/flashcards/FlashcardStudy'
import { ExplanationPanel } from '@/components/flashcards/ExplanationPanel'
import { EditCardDialog, type CardContent } from '@/components/flashcards/EditCardDialog'
import { NeedsAttentionBadge, NeedsAttentionHint } from '@/components/flashcards/NeedsAttention'
import { useOnlineStatus } from '@/hooks/useOnlineStatus'
import { flashcardsApi } from '@/services/api'
import { cn } from '@/lib/utils'
import { queryKeys, studyQueueQueryOptions } from '@/lib/constants'
import { ratingStyles } from '@/lib/studyColors'
import {
  PRACTICE_FILTER_LABELS,
  PRACTICE_RATING_HINTS,
  parsePracticeTarget,
  practiceDecksKey,
  practiceRemaining,
  ratePractice,
  startPractice,
  type PracticeState,
} from '@/lib/practice'
import type { FlashcardStudy as FlashcardStudyType, PracticeResponse } from '@/types'

/**
 * Practice round (`/flashcards/practice?decks=1,2&filter=weak`): the cards
 * are loaded once and rated only in the browser. Nothing is sent to the
 * server, so practising never changes when a card is due.
 */
export default function PracticeSession() {
  const [searchParams] = useSearchParams()
  const navigate = useNavigate()
  const target = parsePracticeTarget(searchParams.get('decks'), searchParams.get('filter'))
  const singleDeckId = target?.deckIds.length === 1 ? target.deckIds[0] : undefined
  const backPath = singleDeckId ? `/flashcards/${singleDeckId}` : '/flashcards'
  const backLabel = singleDeckId ? 'Back to deck' : 'Back to decks'
  const online = useOnlineStatus()

  const {
    data,
    isLoading,
    error,
    refetch,
  } = useQuery({
    ...studyQueueQueryOptions,
    queryKey: queryKeys.practiceCards(
      target ? practiceDecksKey(target.deckIds) : '',
      target?.filter ?? 'all',
    ),
    queryFn: () => flashcardsApi.getPracticeCards(target!.deckIds, target!.filter),
    enabled: !!target,
  })

  // Header title of a single-deck round (usually cached from the deck page)
  const { data: deck } = useQuery({
    queryKey: queryKeys.flashcardDeck(singleDeckId),
    queryFn: () => flashcardsApi.getDeck(singleDeckId!),
    enabled: singleDeckId !== undefined,
  })

  const [practice, setPractice] = useState<PracticeState | null>(null)
  const [startedFrom, setStartedFrom] = useState<PracticeResponse | null>(null)
  // Start the round once per loaded response (render-time adjustment)
  if (data && startedFrom !== data) {
    setStartedFrom(data)
    setPractice(startPractice(data.cards))
  }

  // Same tools as in study mode: explanation panel and editing
  const [panelCardId, setPanelCardId] = useState<number | null>(null)
  const [panelOpen, setPanelOpen] = useState(false)
  const [editingCard, setEditingCard] = useState<FlashcardStudyType | null>(null)
  const [cardEdits, setCardEdits] = useState<Record<number, CardContent>>({})
  const cardAreaRef = useRef<HTMLDivElement>(null)

  const withEdits = (card: FlashcardStudyType) => ({ ...card, ...cardEdits[card.id] })
  const current = practice?.current ? withEdits(practice.current) : null
  const currentKey = current && practice ? `${current.id}-${practice.reviewsDone}` : null

  useEffect(() => {
    cardAreaRef.current?.scrollTo({ top: 0 })
  }, [currentKey])

  // Esc leaves the round; an open explanation or edit dialog closes first
  useEffect(() => {
    if (!current) return
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== 'Escape' || editingCard) return
      e.preventDefault()
      if (panelOpen && panelCardId === current.id) setPanelOpen(false)
      else navigate(backPath)
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  })

  const handleRate = (rating: 1 | 2 | 3 | 4) => {
    setPractice((state) => (state ? ratePractice(state, rating) : state))
    setPanelOpen(false)
  }

  const fullScreen = 'fixed inset-0 bg-background z-50 flex flex-col items-center justify-center p-4'
  const backButton = (
    <Button variant="outline" onClick={() => navigate(backPath)}>
      <ArrowLeft className="h-4 w-4 mr-2" />
      {backLabel}
    </Button>
  )

  if (!target) {
    return (
      <div className={fullScreen}>
        <EmptyState
          icon={Layers}
          title="No decks selected"
          description="Open a deck, or tick decks in the deck list, and choose Practice."
          className="border-0"
          action={backButton}
        />
      </div>
    )
  }

  if (error) {
    return (
      <div className={cn(fullScreen, 'text-center')}>
        <div className="mb-4 flex h-10 w-10 items-center justify-center rounded-lg border border-destructive/30 bg-destructive/10">
          <CloudOff className="h-5 w-5 text-destructive" />
        </div>
        <h2 className="text-xl font-semibold tracking-tight">Could not load the cards</h2>
        <p className="mt-1 max-w-sm text-sm text-muted-foreground">
          {error instanceof Error ? error.message : 'Practice needs a connection to Scio.'}
        </p>
        <div className="mt-6 flex gap-2">
          {backButton}
          <Button onClick={() => refetch()}>Try again</Button>
        </div>
      </div>
    )
  }

  if (isLoading || !practice || !data) {
    return (
      <div className={fullScreen}>
        <Loader2 className="h-8 w-8 animate-spin text-muted-foreground" />
      </div>
    )
  }

  const filterLabel = PRACTICE_FILTER_LABELS[target.filter]
  const roundTitle = singleDeckId ? deck?.title ?? 'Practice' : `${target.deckIds.length} decks`

  if (practice.cardCount === 0) {
    return (
      <div className={fullScreen}>
        <EmptyState
          icon={SearchX}
          title="Nothing to practice"
          description={`No cards match “${filterLabel}” right now.`}
          className="border-0"
          action={backButton}
        />
      </div>
    )
  }

  const editDialog = editingCard && (
    <EditCardDialog
      cardId={editingCard.id}
      initial={{ front: editingCard.front, back: editingCard.back }}
      onClose={() => setEditingCard(null)}
      onSaved={(content) => {
        setCardEdits((prev) => ({ ...prev, [editingCard.id]: content }))
        // The stored explanation was deleted with the edit
        if (panelCardId === editingCard.id) setPanelCardId(null)
        setEditingCard(null)
      }}
    />
  )

  // ---------- End of the round ----------
  if (!current) {
    const missedCards = practice.missedIds
      .map((id) => data.cards.find((c) => c.id === id))
      .filter((c): c is FlashcardStudyType => c !== undefined)
      .map(withEdits)
    const rightFirstTime = practice.cardCount - missedCards.length
    const ratingTotal = practice.reviewsDone

    return (
      <div className="fixed inset-0 z-50 overflow-y-auto bg-background">
        <div className="mx-auto flex min-h-full w-full max-w-md flex-col justify-center px-4 py-10">
          <div className="text-center">
            <div className="mx-auto mb-4 flex h-10 w-10 items-center justify-center rounded-lg border bg-card">
              <CheckCircle2 className="h-5 w-5 text-success" />
            </div>
            <h1 className="text-2xl font-semibold tracking-tight">Practice complete</h1>
            <p className="mt-1 truncate text-sm text-muted-foreground">
              {roundTitle} · {filterLabel}
            </p>
          </div>

          <div className="mt-6 rounded-xl border bg-card p-5 sm:p-6">
            <div className="flex items-baseline gap-2">
              <span className="text-5xl font-semibold tabular-nums tracking-tight">{rightFirstTime}</span>
              <span className="text-sm text-muted-foreground">
                of {practice.cardCount} card{practice.cardCount !== 1 ? 's' : ''} right the first time
              </span>
            </div>
            <div
              className="mt-5 flex h-1.5 overflow-hidden rounded-full bg-secondary"
              role="img"
              aria-label={ratingStyles.map((s) => `${s.label} ${practice.stats[s.key]}`).join(', ')}
            >
              {ratingTotal > 0 &&
                ratingStyles.map((style) => (
                  <div
                    key={style.key}
                    className={style.fill}
                    style={{ width: `${(practice.stats[style.key] / ratingTotal) * 100}%` }}
                  />
                ))}
            </div>
            <dl className="mt-4 grid grid-cols-4 gap-2">
              {ratingStyles.map((style) => (
                <div key={style.key}>
                  <dt className="flex items-center gap-1.5 text-xs text-muted-foreground">
                    <span className={cn('h-1.5 w-1.5 rounded-full', style.fill)} aria-hidden />
                    {style.label}
                  </dt>
                  <dd
                    className={cn(
                      'mt-0.5 text-lg font-semibold tabular-nums',
                      practice.stats[style.key] > 0 ? style.text : 'text-muted-foreground',
                    )}
                  >
                    {practice.stats[style.key]}
                  </dd>
                </div>
              ))}
            </dl>
          </div>

          {missedCards.length > 0 && (
            <section className="mt-6 space-y-2">
              <h2 className="text-sm font-semibold">
                Needed a repeat <span className="font-normal text-muted-foreground">{missedCards.length}</span>
              </h2>
              <div className="[&>*+*]:border-t overflow-hidden rounded-xl border bg-card">
                {missedCards.map((card) => (
                  <div key={card.id} className="flex items-center gap-3 px-4 py-2.5">
                    <p className="min-w-0 flex-1 truncate text-sm">{card.front}</p>
                    {card.needs_attention && <NeedsAttentionBadge lapses={card.lapses ?? 0} />}
                    <Button
                      variant="ghost"
                      size="sm"
                      className="h-8 shrink-0 text-brand hover:text-brand"
                      onClick={() => setEditingCard(card)}
                      disabled={!online}
                    >
                      <Pencil className="h-3.5 w-3.5 mr-1.5" />
                      Edit
                    </Button>
                  </div>
                ))}
              </div>
            </section>
          )}

          <div className="mt-6 flex flex-col-reverse gap-2 sm:flex-row">
            <Button variant="outline" className="flex-1" onClick={() => navigate(backPath)}>
              {backLabel}
            </Button>
            <Button
              className="flex-1"
              onClick={() =>
                setPractice(startPractice(missedCards.length > 0 ? missedCards : data.cards.map(withEdits)))
              }
            >
              <RotateCcw className="h-4 w-4 mr-2" />
              {missedCards.length > 0
                ? `Practice ${missedCards.length === 1 ? 'this card' : `these ${missedCards.length}`} again`
                : 'Practice again'}
            </Button>
          </div>
          <p className="mt-3 text-center text-xs text-muted-foreground">
            Your schedule is unchanged. Due cards still show up in Study as usual.
          </p>
        </div>
        {editDialog}
      </div>
    )
  }

  // ---------- Round in progress ----------
  const remaining = practiceRemaining(practice)
  const progress = (practice.reviewsDone / (practice.reviewsDone + remaining)) * 100
  const panelVisible = panelOpen && panelCardId === current.id
  const toggleExplanation = () => {
    if (panelVisible) {
      setPanelOpen(false)
    } else {
      setPanelCardId(current.id)
      setPanelOpen(true)
    }
  }

  return (
    <div className="fixed inset-0 bg-background z-50 flex flex-col">
      <header className="grid grid-cols-[1fr_auto_1fr] items-center gap-3 px-2 py-2 sm:px-4 border-b">
        <Button
          variant="ghost"
          size="sm"
          onClick={() => navigate(backPath)}
          className="justify-self-start text-muted-foreground hover:text-foreground"
          aria-label="Exit practice"
        >
          <ArrowLeft className="h-4 w-4 sm:mr-2" />
          <span className="hidden sm:inline">Exit</span>
          <kbd className="ml-2 hidden rounded border bg-muted px-1 font-mono text-[11px] font-normal sm:inline">Esc</kbd>
        </Button>
        <h1 className="flex min-w-0 items-center gap-2 text-sm font-medium">
          <span className="max-w-[30vw] truncate sm:max-w-xs">{roundTitle}</span>
          <span className="shrink-0 rounded-full border border-brand/35 bg-brand/5 px-2 py-px text-[11px] font-medium text-brand">
            Practice
          </span>
        </h1>
        <div className="justify-self-end pr-2 text-sm text-muted-foreground tabular-nums">
          <span className="hidden sm:inline">{practice.reviewsDone} done · </span>
          <span className="font-medium text-foreground">{remaining}</span> left
        </div>
      </header>

      <Progress value={progress} className="h-1 rounded-none" />
      <SignedOutBar />
      <p className="flex items-center justify-center gap-1.5 border-b bg-muted/60 px-4 py-1.5 text-center text-xs text-muted-foreground">
        <Info className="h-3.5 w-3.5 shrink-0 text-brand" aria-hidden />
        Practice mode: does not affect your schedule
      </p>

      <div className="flex flex-1 min-h-0">
        <div
          ref={cardAreaRef}
          className="flex-1 min-w-0 min-h-0 flex flex-col items-center p-4 sm:p-8 overflow-x-hidden overflow-y-auto"
        >
          <div className="my-auto flex w-full flex-col items-center">
            <div className="w-full">
              {current.needs_attention && <NeedsAttentionHint lapses={current.lapses ?? 0} />}
              {current.deck_title && (
                <p className="mx-auto mb-3 flex w-fit max-w-full items-center gap-1.5 rounded-full border bg-card px-2.5 py-1 text-xs text-muted-foreground">
                  <Layers className="h-3.5 w-3.5 shrink-0" aria-hidden />
                  <span className="truncate">{current.deck_title}</span>
                </p>
              )}
              <FlashcardStudy
                key={currentKey}
                card={current}
                onRate={handleRate}
                onExplain={toggleExplanation}
                onEdit={() => setEditingCard(current)}
                explainOpen={panelVisible}
                toolsDisabled={!online}
                ratingHints={PRACTICE_RATING_HINTS}
              />
            </div>
          </div>
        </div>

        {panelCardId === current.id && (
          <ExplanationPanel
            key={current.id}
            cardId={current.id}
            open={panelOpen}
            disabled={!online}
            onClose={() => setPanelOpen(false)}
          />
        )}
      </div>

      {editDialog}

      <div className="flex justify-center gap-5 sm:gap-6 py-3 border-t text-xs text-muted-foreground">
        {ratingStyles.map((style) => (
          <span key={style.key} className="flex items-center gap-1.5">
            <span
              className={cn('h-1.5 w-1.5 rounded-full', practice.stats[style.key] > 0 ? style.fill : 'bg-border')}
              aria-hidden
            />
            {style.label}
            <span
              className={cn(
                'tabular-nums font-medium',
                practice.stats[style.key] > 0 ? 'text-foreground' : 'text-muted-foreground',
              )}
            >
              {practice.stats[style.key]}
            </span>
          </span>
        ))}
      </div>
    </div>
  )
}
