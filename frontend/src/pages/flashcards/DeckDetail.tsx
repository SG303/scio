import { useState } from 'react'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { Download, FolderOpen, MoreHorizontal, Pencil, Plus, SearchX, Trash2, Upload } from 'lucide-react'
import { Link, useNavigate, useParams } from 'react-router-dom'
import { Choices } from '@/components/Choices'
import { ConfirmDialog } from '@/components/ConfirmDialog'
import { EmptyState } from '@/components/EmptyState'
import { CardDialog } from '@/components/flashcards/CardDialog'
import { PracticeDialog } from '@/components/flashcards/PracticeDialog'
import { textButtonClass } from '@/components/List'
import { PageHeader } from '@/components/PageHeader'
import { QueryState } from '@/components/QueryState'
import { AssignSubjectDialog } from '@/components/SubjectAssignment'
import { toast } from '@/components/Toaster'
import { Button } from '@/components/ui/button'
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog'
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select'
import { Textarea } from '@/components/ui/textarea'
import { queryKeys } from '@/lib/constants'
import { deckStudyCount } from '@/lib/decks'
import { t } from '@/lib/i18n'
import { ApiError, flashcardsApi, subjectsApi } from '@/services/api'
import type { Flashcard, FlashcardDeckWithStats, NewCardOrder } from '@/types'

type OpenDialog = 'settings' | 'subject' | 'import' | 'delete' | 'practice'

export default function DeckDetail() {
  const { deckId } = useParams<{ deckId: string }>()
  const id = Number(deckId)
  const navigate = useNavigate()
  const queryClient = useQueryClient()
  const [dialog, setDialog] = useState<OpenDialog | null>(null)
  const closeDialog = () => setDialog(null)
  /** The card being edited, or 'new' */
  const [editing, setEditing] = useState<Flashcard | 'new' | null>(null)
  const [filter, setFilter] = useState<'all' | 'difficult'>('all')

  const deckQuery = useQuery({ queryKey: queryKeys.flashcardDeck(id), queryFn: () => flashcardsApi.getDeck(id) })
  const cardsQuery = useQuery({ queryKey: queryKeys.flashcardCards(id), queryFn: () => flashcardsApi.listCards(id) })
  // Only names the subject
  const { data: subjects = [] } = useQuery({ queryKey: queryKeys.subjects, queryFn: subjectsApi.list })

  const exportDeck = useMutation({
    mutationFn: (format: 'apkg' | 'csv') => flashcardsApi.exportDeck(id, format, deckQuery.data!.title),
    onSuccess: () => toast.success(t.deck.exported),
    onError: (err) => toast.error(err.message || t.deck.exportFailed),
  })
  const deleteDeck = useMutation({
    mutationFn: () => flashcardsApi.deleteDeck(id),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: queryKeys.flashcardDecks })
      queryClient.invalidateQueries({ queryKey: queryKeys.flashcardStats })
      queryClient.invalidateQueries({ queryKey: queryKeys.subjects })
      navigate('/flashcards', { replace: true })
    },
    onError: (err) => toast.error(err.message || t.deck.deleteFailed),
  })

  const error = deckQuery.error ?? cardsQuery.error
  if (error instanceof ApiError && error.status === 404) {
    return (
      <EmptyState
        icon={SearchX}
        title={t.deck.notFound}
        description={t.deck.notFoundText}
        action={
          <Link to="/flashcards" className={textButtonClass}>
            {t.study.toDecks}
          </Link>
        }
      />
    )
  }
  const { data: deck } = deckQuery
  const { data: cards } = cardsQuery
  if (error || !deck || !cards) {
    return (
      <QueryState
        loading={!error}
        error={error}
        onRetry={() => {
          deckQuery.refetch()
          cardsQuery.refetch()
        }}
      />
    )
  }

  const difficult = cards.filter((card) => card.needs_attention)
  // Back to all cards once no difficult one is left
  const shown = filter === 'difficult' && difficult.length > 0 ? difficult : cards
  const studyCount = deckStudyCount(deck)
  const states = [
    subjects.find((subject) => subject.id === deck.subject_id)?.title,
    deck.new_cards > 0 && t.deck.fresh(deck.new_cards),
    deck.learning_cards > 0 && t.deck.learning(deck.learning_cards),
    deck.review_cards > 0 && t.deck.review(deck.review_cards),
  ].filter(Boolean)

  return (
    <div>
      <PageHeader
        back={{ to: '/flashcards', label: t.nav.flashcards }}
        title={deck.title}
        description={
          <>
            {states.join(', ')}
            {deck.description && <span className="mt-1.5 block">{deck.description}</span>}
          </>
        }
        actions={
          <DropdownMenu>
            <DropdownMenuTrigger asChild>
              <Button
                variant="ghost"
                size="icon"
                className="-mr-2.5 text-muted-foreground hover:text-foreground"
                aria-label={t.deck.more}
              >
                <MoreHorizontal className="h-5 w-5" strokeWidth={1.75} />
              </Button>
            </DropdownMenuTrigger>
            <DropdownMenuContent align="end" className="min-w-[12rem]">
              <DropdownMenuItem onClick={() => setDialog('settings')}>
                <Pencil className="mr-2 h-4 w-4" />
                {t.deck.edit}
              </DropdownMenuItem>
              <DropdownMenuItem onClick={() => setDialog('subject')}>
                <FolderOpen className="mr-2 h-4 w-4" />
                {t.deck.subject}
              </DropdownMenuItem>
              <DropdownMenuItem onClick={() => setDialog('import')}>
                <Upload className="mr-2 h-4 w-4" />
                {t.deck.import}
              </DropdownMenuItem>
              <DropdownMenuItem disabled={exportDeck.isPending} onClick={() => exportDeck.mutate('apkg')}>
                <Download className="mr-2 h-4 w-4" />
                {t.deck.exportAnki}
              </DropdownMenuItem>
              <DropdownMenuItem disabled={exportDeck.isPending} onClick={() => exportDeck.mutate('csv')}>
                <Download className="mr-2 h-4 w-4" />
                {t.deck.exportCsv}
              </DropdownMenuItem>
              <DropdownMenuSeparator />
              <DropdownMenuItem
                className="text-destructive focus:text-destructive"
                onClick={() => setDialog('delete')}
              >
                <Trash2 className="mr-2 h-4 w-4" />
                {t.deck.delete}
              </DropdownMenuItem>
            </DropdownMenuContent>
          </DropdownMenu>
        }
      />

      {cards.length === 0 ? (
        <EmptyState
          title={t.deck.empty}
          description={t.deck.emptyText}
          className="mt-4"
          action={
            <>
              <Button onClick={() => setEditing('new')}>{t.deck.addCardTitle}</Button>
              <Link to="/flashcards/create" className={textButtonClass}>
                {t.deck.generate}
              </Link>
            </>
          }
        />
      ) : (
        <>
          <div className="mt-6 flex flex-wrap items-center gap-x-5 gap-y-1">
            {studyCount > 0 ? (
              <Button asChild>
                <Link to={`/flashcards/${id}/study`}>{t.decks.studyCount(studyCount)}</Link>
              </Button>
            ) : (
              <span className="text-muted-foreground">{t.decks.nothingDue}</span>
            )}
            {/* Works with nothing due; never changes the schedule */}
            <button type="button" className={textButtonClass} onClick={() => setDialog('practice')}>
              {t.deck.practice}
            </button>
          </div>

          <div className="mt-8 flex items-center justify-between gap-4">
            {difficult.length > 0 ? (
              <Choices
                label={t.deck.showCards}
                options={[
                  { value: 'all', label: t.count.cards(cards.length) },
                  { value: 'difficult', label: t.deck.difficult(difficult.length) },
                ]}
                value={shown === cards ? 'all' : 'difficult'}
                onChange={setFilter}
              />
            ) : (
              <h2 className="text-base font-semibold tracking-normal">{t.count.cards(cards.length)}</h2>
            )}
            <button
              type="button"
              className={textButtonClass}
              aria-label={t.deck.addCardTitle}
              onClick={() => setEditing('new')}
            >
              <Plus className="h-[18px] w-[18px]" strokeWidth={1.75} aria-hidden />
              {t.deck.addCard}
            </button>
          </div>
          <ul className="mt-1">
            {shown.map((card) => (
              <li key={card.id}>
                <button
                  type="button"
                  onClick={() => setEditing(card)}
                  className="block w-full rounded-md py-2.5 text-left focus-visible:outline-hidden focus-visible:ring-2 focus-visible:ring-ring"
                >
                  <span className="block font-medium [overflow-wrap:anywhere]">{card.front}</span>
                  <span className="mt-0.5 line-clamp-2 text-[13px] leading-5 text-muted-foreground [overflow-wrap:anywhere]">
                    {card.back}
                  </span>
                  {card.needs_attention && (
                    <span className="mt-0.5 block text-[13px] leading-5 text-warning">
                      {t.card.forgotten(card.lapses)}
                    </span>
                  )}
                </button>
              </li>
            ))}
          </ul>
        </>
      )}

      {editing && (
        <CardDialog deckId={id} card={editing === 'new' ? null : editing} onClose={() => setEditing(null)} />
      )}
      <PracticeDialog deckIds={[id]} open={dialog === 'practice'} onOpenChange={(open) => !open && closeDialog()} />
      <AssignSubjectDialog
        target={
          dialog === 'subject' ? { kind: 'deck', id, title: deck.title, subjectId: deck.subject_id } : null
        }
        subjects={subjects}
        onClose={closeDialog}
      />
      {dialog === 'settings' && <DeckSettings deck={deck} onClose={closeDialog} />}
      {dialog === 'import' && <ImportCards deckId={id} onClose={closeDialog} />}
      <ConfirmDialog
        open={dialog === 'delete'}
        title={t.deck.deleteTitle(deck.title)}
        text={t.deck.deleteText}
        action={t.deck.delete}
        pending={deleteDeck.isPending}
        onConfirm={() => deleteDeck.mutate()}
        onClose={closeDialog}
      />
    </div>
  )
}

/** Title, description and how new cards are introduced. */
function DeckSettings({ deck, onClose }: { deck: FlashcardDeckWithStats; onClose: () => void }) {
  const queryClient = useQueryClient()
  const [form, setForm] = useState({
    title: deck.title,
    description: deck.description ?? '',
    new_cards_per_day: deck.new_cards_per_day,
    new_card_order: deck.new_card_order,
  })
  const save = useMutation({
    mutationFn: () => flashcardsApi.updateDeck(deck.id, form),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: queryKeys.flashcardDeck(deck.id) })
      queryClient.invalidateQueries({ queryKey: queryKeys.flashcardDecks })
      onClose()
    },
    onError: (err) => toast.error(err.message || t.deck.settingsFailed),
  })

  return (
    <Dialog open onOpenChange={(open) => !open && onClose()}>
      <DialogContent aria-describedby="">
        <DialogHeader>
          <DialogTitle>{t.deck.settingsTitle}</DialogTitle>
        </DialogHeader>
        <div className="space-y-4">
          <div className="space-y-2">
            <Label htmlFor="deck-title">{t.deck.name}</Label>
            <Input
              id="deck-title"
              value={form.title}
              onChange={(event) => setForm({ ...form, title: event.target.value })}
              maxLength={255}
            />
          </div>
          <div className="space-y-2">
            <Label htmlFor="deck-description">{t.deck.description}</Label>
            <Textarea
              id="deck-description"
              value={form.description}
              onChange={(event) => setForm({ ...form, description: event.target.value })}
              rows={3}
            />
          </div>
          <div className="space-y-2">
            <Label htmlFor="deck-new-cards">{t.deck.newPerDay}</Label>
            <Input
              id="deck-new-cards"
              type="number"
              min={1}
              max={100}
              value={form.new_cards_per_day}
              onChange={(event) =>
                setForm({
                  ...form,
                  new_cards_per_day: Math.max(1, Math.min(100, Number(event.target.value) || 1)),
                })
              }
            />
            <p className="text-[13px] text-muted-foreground">{t.deck.newPerDayHint}</p>
          </div>
          <div className="space-y-2">
            <Label htmlFor="deck-new-card-order">{t.deck.order}</Label>
            <Select
              value={form.new_card_order}
              onValueChange={(value) => setForm({ ...form, new_card_order: value as NewCardOrder })}
            >
              <SelectTrigger id="deck-new-card-order">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="created">{t.deck.orderOldest}</SelectItem>
                <SelectItem value="random">{t.deck.orderRandom}</SelectItem>
              </SelectContent>
            </Select>
          </div>
        </div>
        <DialogFooter>
          <Button variant="outline" onClick={onClose}>
            {t.cancel}
          </Button>
          <Button onClick={() => save.mutate()} disabled={save.isPending || !form.title.trim()}>
            {save.isPending ? t.saving : t.save}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}

function ImportCards({ deckId, onClose }: { deckId: number; onClose: () => void }) {
  const queryClient = useQueryClient()
  const [file, setFile] = useState<File | null>(null)
  const importCards = useMutation({
    mutationFn: (csv: File) => flashcardsApi.importCards(deckId, csv),
    onSuccess: (result) => {
      toast.success(t.deck.imported(result.cards_imported, result.rows_skipped))
      queryClient.invalidateQueries({ queryKey: queryKeys.flashcardDeck(deckId) })
      queryClient.invalidateQueries({ queryKey: queryKeys.flashcardCards(deckId) })
      queryClient.invalidateQueries({ queryKey: queryKeys.flashcardDecks })
      onClose()
    },
    onError: (err) => toast.error(err.message || t.deck.importFailed),
  })

  return (
    <Dialog open onOpenChange={(open) => !open && onClose()}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>{t.deck.importTitle}</DialogTitle>
          <DialogDescription>{t.deck.importText}</DialogDescription>
        </DialogHeader>
        <Input
          type="file"
          accept=".csv,text/csv"
          aria-label={t.deck.importTitle}
          onChange={(event) => setFile(event.target.files?.[0] ?? null)}
        />
        <DialogFooter>
          <Button variant="outline" onClick={onClose}>
            {t.cancel}
          </Button>
          <Button onClick={() => file && importCards.mutate(file)} disabled={!file || importCards.isPending}>
            {importCards.isPending ? t.deck.importing : t.deck.importAction}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}
