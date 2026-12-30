import { useState } from 'react'
import { useQuery } from '@tanstack/react-query'
import { Check, Layers, Plus } from 'lucide-react'
import { Link, useNavigate } from 'react-router-dom'
import { EmptyState } from '@/components/EmptyState'
import { PracticeDialog } from '@/components/flashcards/PracticeDialog'
import { List, ListRow, RowText, textButtonClass } from '@/components/List'
import { PageHeader } from '@/components/PageHeader'
import { QueryState } from '@/components/QueryState'
import { Button } from '@/components/ui/button'
import { queryKeys } from '@/lib/constants'
import { deckIsStudiable, deckStudyCount } from '@/lib/decks'
import { t } from '@/lib/i18n'
import { MAX_MIXED_DECKS, studyTargetOf, studyTargetPath } from '@/lib/studyTarget'
import { cn } from '@/lib/utils'
import { flashcardsApi, subjectsApi } from '@/services/api'
import type { FlashcardDeckWithStats } from '@/types'

export default function FlashcardDecks() {
  const navigate = useNavigate()
  // Decks picked to study or practice together; null: not picking
  const [picked, setPicked] = useState<number[] | null>(null)
  const [practicing, setPracticing] = useState(false)

  const { data: decks = [], isLoading, error, refetch } = useQuery({
    queryKey: queryKeys.flashcardDecks,
    queryFn: flashcardsApi.listDecks,
  })
  // Only names the subjects
  const { data: subjects = [] } = useQuery({ queryKey: queryKeys.subjects, queryFn: subjectsApi.list })

  if (isLoading || error) return <QueryState loading={isLoading} error={error} onRetry={refetch} />

  const due = decks.filter(deckIsStudiable)
  const others = decks.filter((deck) => !deckIsStudiable(deck))
  const count = (list: FlashcardDeckWithStats[]) => list.reduce((sum, deck) => sum + deckStudyCount(deck), 0)

  const pickedDecks = decks.filter((deck) => picked?.includes(deck.id))
  const pickedDue = pickedDecks.filter(deckIsStudiable)
  const target = studyTargetOf(pickedDue.map((deck) => deck.id))
  const toggle = (id: number) =>
    setPicked((ids) => ids && (ids.includes(id) ? ids.filter((other) => other !== id) : [...ids, id]))

  const row = (deck: FlashcardDeckWithStats) => {
    const subject = subjects.find(({ id }) => id === deck.subject_id)?.title
    const details = [subject, t.count.cards(deck.total_cards)].filter(Boolean).join(', ')
    const studyCount = deckStudyCount(deck)

    if (picked) {
      const isPicked = picked.includes(deck.id)
      return (
        <button
          key={deck.id}
          type="button"
          role="checkbox"
          aria-checked={isPicked}
          disabled={deck.total_cards === 0 || (!isPicked && picked.length >= MAX_MIXED_DECKS)}
          onClick={() => toggle(deck.id)}
          className="flex min-h-[3.9rem] w-full items-center gap-4 rounded-md text-left focus-visible:outline-hidden focus-visible:ring-2 focus-visible:ring-ring disabled:opacity-50 nav:min-h-[3.35rem]"
        >
          <span
            aria-hidden
            className={cn(
              'grid h-[1.35rem] w-[1.35rem] shrink-0 place-items-center rounded-[5px] border',
              isPicked ? 'border-primary bg-primary text-primary-foreground' : 'border-input'
            )}
          >
            {isPicked && <Check className="h-4 w-4" strokeWidth={2.5} />}
          </span>
          <RowText title={deck.title} details={details} />
          {studyCount > 0 && (
            <span className="shrink-0 text-[13px] text-muted-foreground">{t.start.subjectDue(studyCount)}</span>
          )}
        </button>
      )
    }

    return (
      <ListRow key={deck.id}>
        <Link
          to={`/flashcards/${deck.id}`}
          className="min-w-0 flex-1 rounded-md hover:underline hover:decoration-1 hover:underline-offset-4 focus-visible:outline-hidden focus-visible:ring-2 focus-visible:ring-ring"
        >
          <RowText title={deck.title} details={details} />
        </Link>
        {studyCount > 0 && (
          <Link
            to={`/flashcards/${deck.id}/study`}
            aria-label={t.decks.studyLabel(deck.title, studyCount)}
            className={cn(textButtonClass, 'shrink-0 font-semibold text-brand hover:text-brand')}
          >
            {t.decks.studyCount(studyCount)}
          </Link>
        )}
      </ListRow>
    )
  }

  return (
    <div>
      <PageHeader
        title={t.decks.title}
        actions={
          picked ? (
            <button type="button" className={textButtonClass} onClick={() => setPicked(null)}>
              {t.done}
            </button>
          ) : (
            decks.length > 0 && (
              <Button variant="outline" asChild>
                <Link to="/flashcards/create">
                  <Plus className="mr-2 h-4 w-4" />
                  {t.decks.add}
                </Link>
              </Button>
            )
          )
        }
      />

      {decks.length === 0 ? (
        <EmptyState
          icon={Layers}
          title={t.decks.empty}
          description={t.decks.emptyText}
          className="mt-6"
          action={
            <Button asChild>
              <Link to="/flashcards/create">{t.decks.add}</Link>
            </Button>
          }
        />
      ) : (
        <>
          <p className="mt-6 text-muted-foreground">
            {picked ? t.decks.pick : due.length > 0 ? t.decks.due(count(due), due.length) : t.decks.nothingDue}
          </p>
          {due.length > 0 && <List className="mt-3">{due.map(row)}</List>}
          {others.length > 0 && <List className="mt-5">{others.map(row)}</List>}
          {!picked && decks.length > 1 && (
            <button type="button" className={cn(textButtonClass, 'mt-3')} onClick={() => setPicked([])}>
              {t.decks.several}
            </button>
          )}
        </>
      )}

      {picked && (
        <div className="fixed inset-x-0 bottom-[calc(4rem+env(safe-area-inset-bottom))] z-30 flex items-center justify-between gap-5 bg-background px-5 py-3 nav:static nav:mt-5 nav:justify-start nav:px-0">
          <Button disabled={!target} onClick={() => target && navigate(studyTargetPath(target))}>
            {t.decks.studyCount(count(pickedDue))}
          </Button>
          <button
            type="button"
            className={textButtonClass}
            disabled={pickedDecks.length === 0}
            onClick={() => setPracticing(true)}
          >
            {t.decks.practice}
          </button>
        </div>
      )}

      <PracticeDialog
        deckIds={pickedDecks.map((deck) => deck.id)}
        open={practicing && pickedDecks.length > 0}
        onOpenChange={setPracticing}
      />
    </div>
  )
}
