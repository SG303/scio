import { useEffect, useState } from 'react'
import { useNavigate, useSearchParams } from 'react-router-dom'
import { useQuery } from '@tanstack/react-query'
import { CloudOff, Loader2 } from 'lucide-react'
import { SignedOutBar } from '@/components/auth/SignedOutBar'
import { Button } from '@/components/ui/button'
import { EmptyState } from '@/components/EmptyState'
import { FlashcardStudy } from '@/components/flashcards/FlashcardStudy'
import { ExplanationPanel } from '@/components/flashcards/ExplanationPanel'
import { EditCardDialog, type CardContent } from '@/components/flashcards/EditCardDialog'
import { RatingBreakdown } from '@/components/flashcards/RatingBreakdown'
import { CardNotes, StudyHeader } from '@/components/flashcards/StudyHeader'
import { FullPage } from '@/components/flashcards/FullPage'
import { textButtonClass } from '@/components/List'
import { useOnlineStatus } from '@/hooks/useOnlineStatus'
import { ApiError, flashcardsApi } from '@/services/api'
import { t } from '@/lib/i18n'
import { queryKeys, studyQueueQueryOptions } from '@/lib/constants'
import {
  parsePracticeTarget,
  practiceDecksKey,
  practiceFilterLabel,
  practiceRatingHint,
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
  const backLabel = singleDeckId ? t.study.toDeck : t.study.toDecks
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

  const withEdits = (card: FlashcardStudyType) => ({ ...card, ...cardEdits[card.id] })
  const current = practice?.current ? withEdits(practice.current) : null
  const currentKey = current && practice ? `${current.id}-${practice.reviewsDone}` : null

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

  const backButton = (
    <Button variant="outline" onClick={() => navigate(backPath)}>
      {backLabel}
    </Button>
  )

  if (!target) {
    return (
      <FullPage>
        <EmptyState title={t.study.noDecks} description={t.practice.noDecksText} action={backButton} />
      </FullPage>
    )
  }

  if (error) {
    return (
      <FullPage>
        <EmptyState
          icon={CloudOff}
          title={t.practice.loadFailed}
          description={error instanceof ApiError ? error.message : t.practice.needsConnection}
          action={
            <>
              <Button onClick={() => refetch()}>{t.tryAgain}</Button>
              <button type="button" className={textButtonClass} onClick={() => navigate(backPath)}>
                {backLabel}
              </button>
            </>
          }
        />
      </FullPage>
    )
  }

  if (isLoading || !practice || !data) {
    return (
      <FullPage>
        <Loader2 className="mx-auto h-6 w-6 animate-spin text-muted-foreground" aria-label={t.page.loading} />
      </FullPage>
    )
  }

  const filterLabel = practiceFilterLabel(target.filter)
  const roundTitle = singleDeckId
    ? (deck?.title ?? t.practice.title)
    : t.count.decks(target.deckIds.length)

  if (practice.cardCount === 0) {
    return (
      <FullPage>
        <EmptyState
          title={t.practice.nothing}
          description={t.practice.nothingText(filterLabel)}
          action={backButton}
        />
      </FullPage>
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

    return (
      <FullPage>
        <h1 className="text-[1.75rem] font-semibold">{t.practice.complete}</h1>
        <p className="mt-2 text-muted-foreground">
          {roundTitle}, {filterLabel}
        </p>
        <p className="mt-9 flex flex-wrap items-baseline gap-x-4 gap-y-1">
          <span className="text-[5rem] font-semibold leading-[0.9] tracking-[-0.07em] text-brand">
            {rightFirstTime}
          </span>
          <span className="text-lg text-muted-foreground">{t.practice.rightFirst(practice.cardCount)}</span>
        </p>
        <RatingBreakdown stats={practice.stats} className="mt-8 w-full" />

        {missedCards.length > 0 && (
          <section className="mt-9 w-full">
            <h2 className="text-lg font-semibold">{t.practice.repeated}</h2>
            <ul className="mt-2">
              {missedCards.map((card) => (
                <li key={card.id} className="flex items-center gap-4">
                  <p className="min-w-0 flex-1 truncate">{card.front}</p>
                  <button
                    type="button"
                    className={textButtonClass}
                    aria-label={`${t.edit}: ${card.front}`}
                    onClick={() => setEditingCard(card)}
                    disabled={!online}
                  >
                    {t.edit}
                  </button>
                </li>
              ))}
            </ul>
          </section>
        )}

        <div className="mt-9 flex flex-wrap items-center gap-x-5 gap-y-2">
          <Button
            onClick={() =>
              setPractice(startPractice(missedCards.length > 0 ? missedCards : data.cards.map(withEdits)))
            }
          >
            {t.practice.again(missedCards.length)}
          </Button>
          <button type="button" className={textButtonClass} onClick={() => navigate(backPath)}>
            {backLabel}
          </button>
        </div>
        {editDialog}
      </FullPage>
    )
  }

  // ---------- Round in progress ----------
  const remaining = practiceRemaining(practice)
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
    <div className="fixed inset-0 z-50 flex flex-col bg-background">
      <StudyHeader
        title={roundTitle}
        done={practice.reviewsDone}
        remaining={remaining}
        exitLabel={t.practice.exit}
        onExit={() => navigate(backPath)}
      />
      <SignedOutBar />
      <p className="px-5 pt-2 text-center text-[13px] text-muted-foreground">{t.practice.mode}</p>

      <div className="flex min-h-0 flex-1">
        <FlashcardStudy
          key={currentKey}
          card={current}
          onRate={handleRate}
          onExplain={toggleExplanation}
          onEdit={() => setEditingCard(current)}
          explainOpen={panelVisible}
          toolsDisabled={!online}
          ratingHint={practiceRatingHint}
        >
          <CardNotes
            deck={current.deck_title}
            lapses={current.needs_attention ? (current.lapses ?? 0) : null}
          />
        </FlashcardStudy>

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
    </div>
  )
}
