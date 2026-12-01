import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query'
import { Link, useNavigate } from 'react-router-dom'
import { Plus, Layers, Trash2, BookOpen, FolderOpen, Shuffle, Target } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { QueryState } from '@/components/QueryState'
import { PageHeader, SectionHeader } from '@/components/PageHeader'
import { EmptyState } from '@/components/EmptyState'
import { List, ListRow, ListIcon, RowActions, rowLinkClass } from '@/components/List'
import { deckIsStudiable, deckStudyCount } from '@/lib/decks'
import { cardStates } from '@/lib/studyColors'
import { DropdownMenuItem, DropdownMenuSeparator } from '@/components/ui/dropdown-menu'
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog'
import { toast } from '@/components/Toaster'
import { flashcardsApi, subjectsApi } from '@/services/api'
import { AssignSubjectDialog, SubjectBadge, type AssignTarget } from '@/components/SubjectAssignment'
import { cn } from '@/lib/utils'
import { useState } from 'react'
import { queryKeys } from '@/lib/constants'
import { mixedStudyPath } from '@/lib/studyTarget'
import { PracticeDialog } from '@/components/flashcards/PracticeDialog'

export default function FlashcardDecks() {
  const queryClient = useQueryClient()
  const [deletingDeckId, setDeletingDeckId] = useState<number | null>(null)
  const [assigning, setAssigning] = useState<AssignTarget | null>(null)
  // Decks ticked for a mixed study session or practice round
  const [selectedIds, setSelectedIds] = useState<number[]>([])
  const [showPracticeDialog, setShowPracticeDialog] = useState(false)
  const navigate = useNavigate()

  const { data: decks = [], isLoading, error, refetch } = useQuery({
    queryKey: queryKeys.flashcardDecks,
    queryFn: flashcardsApi.listDecks,
  })

  // Only used for badge titles and the assign dialog — no blocking state
  const { data: subjects = [] } = useQuery({
    queryKey: queryKeys.subjects,
    queryFn: subjectsApi.list,
  })
  const subjectTitle = (id: number | null) => subjects.find((s) => s.id === id)?.title

  const deleteMutation = useMutation({
    mutationFn: flashcardsApi.deleteDeck,
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: queryKeys.flashcardDecks })
      setDeletingDeckId(null)
    },
    onError: (err) => {
      toast.error(err instanceof Error ? err.message : 'Failed to delete deck')
    },
  })

  const handleDelete = () => {
    if (deletingDeckId) {
      deleteMutation.mutate(deletingDeckId)
    }
  }

  // Any deck with cards can be ticked (practice works without due cards);
  // studying together only takes the ticked decks with something due
  const selectableDecks = decks.filter((d) => d.total_cards > 0)
  const selectedDecks = selectableDecks.filter((d) => selectedIds.includes(d.id))
  const selectedStudiable = selectedDecks.filter(deckIsStudiable)
  const canMix = selectableDecks.length >= 2
  const selectedCardCount = selectedStudiable.reduce((sum, d) => sum + deckStudyCount(d), 0)

  const toggleSelected = (deckId: number) => {
    setSelectedIds((ids) =>
      ids.includes(deckId) ? ids.filter((id) => id !== deckId) : [...ids, deckId]
    )
  }

  if (isLoading) {
    return <QueryState loading />
  }

  // P3.3: a failed query is an error, not an empty deck list
  if (error) {
    return <QueryState error={error} onRetry={() => refetch()} />
  }

  return (
    <div className="mx-auto max-w-5xl space-y-8">
      <PageHeader
        title="Flashcard Decks"
        description="Create and study flashcard decks with spaced repetition."
        actions={
          <Button asChild>
            <Link to="/flashcards/create">
              <Plus className="h-4 w-4 mr-2" />
              Create Deck
            </Link>
          </Button>
        }
      />

      {decks.length === 0 ? (
        <EmptyState
          icon={Layers}
          title="No flashcard decks yet"
          description="Create your first flashcard deck to start learning with AI-powered spaced repetition."
          action={
            <Button asChild>
              <Link to="/flashcards/create">
                <Plus className="h-4 w-4 mr-2" />
                Create Your First Deck
              </Link>
            </Button>
          }
        />
      ) : (
        <section className="space-y-3">
          <SectionHeader
            title="Decks"
            meta={decks.length}
            action={
              canMix && selectedDecks.length > 0 && (
                <div className="flex items-center gap-2">
                  <Button variant="ghost" size="sm" onClick={() => setSelectedIds([])}>
                    Clear
                  </Button>
                  {selectedDecks.length < 2 ? (
                    <Button size="sm" disabled title="Tick at least one more deck">
                      Tick one more deck
                    </Button>
                  ) : (
                    <>
                      <Button
                        size="sm"
                        variant="outline"
                        className="border-primary/40 text-primary hover:bg-primary/5 hover:text-primary"
                        onClick={() => setShowPracticeDialog(true)}
                      >
                        <Target className="h-4 w-4 mr-2" />
                        Practice
                        <span className="hidden sm:inline">&nbsp;together</span>
                      </Button>
                      <Button
                        size="sm"
                        disabled={selectedStudiable.length < 2}
                        title={
                          selectedStudiable.length < 2
                            ? 'At least two of the ticked decks need cards due'
                            : undefined
                        }
                        onClick={() => navigate(mixedStudyPath(selectedStudiable.map((d) => d.id)))}
                      >
                        <Shuffle className="h-4 w-4 mr-2" />
                        {selectedStudiable.length < 2 ? (
                          'Study together'
                        ) : (
                          <>
                            <span className="sm:hidden">Study ({selectedCardCount})</span>
                            <span className="hidden sm:inline">
                              Study {selectedStudiable.length} decks together ({selectedCardCount})
                            </span>
                          </>
                        )}
                      </Button>
                    </>
                  )}
                </div>
              )
            }
          />
          <List>
            {decks.map((deck) => {
              const masteryPercent = deck.total_cards > 0
                ? Math.round(((deck.total_cards - deck.new_cards) / deck.total_cards) * 100)
                : 0
              const studiable = deckIsStudiable(deck)
              const stateCounts = {
                new: deck.new_cards,
                learning: deck.learning_cards,
                review: deck.review_cards,
              }

              return (
                <ListRow key={deck.id} interactive>
                  {canMix && (
                    <label
                      className={cn(
                        'relative z-10 -m-2 flex shrink-0 items-center p-2',
                        deck.total_cards > 0 ? 'cursor-pointer' : 'cursor-not-allowed opacity-40'
                      )}
                      title={deck.total_cards > 0 ? undefined : 'No cards in this deck'}
                    >
                      <input
                        type="checkbox"
                        className="h-4 w-4 accent-primary disabled:cursor-not-allowed"
                        checked={deck.total_cards > 0 && selectedIds.includes(deck.id)}
                        disabled={deck.total_cards === 0}
                        onChange={() => toggleSelected(deck.id)}
                        aria-label={`Study or practice ${deck.title} together with other decks`}
                      />
                    </label>
                  )}
                  <ListIcon>
                    <Layers />
                  </ListIcon>
                  <div className="min-w-0 flex-1">
                    <Link
                      to={`/flashcards/${deck.id}`}
                      className={cn('block truncate text-sm font-medium', rowLinkClass)}
                    >
                      {deck.title}
                    </Link>
                    <p className="truncate text-xs text-muted-foreground">
                      <SubjectBadge title={subjectTitle(deck.subject_id)} />{' '}
                      {/* P4.3: honest count — what a fresh queue would deliver now */}
                      {studiable && (
                        <span className="font-medium text-primary sm:hidden">
                          {deckStudyCount(deck)} due ·{' '}
                        </span>
                      )}
                      {deck.total_cards} card{deck.total_cards !== 1 ? 's' : ''} · {masteryPercent}% studied
                      {deck.description && <> · {deck.description}</>}
                    </p>
                  </div>

                  {/* Card states in the shared Stats palette */}
                  <div className="hidden shrink-0 items-center gap-3 text-xs text-muted-foreground md:flex">
                    {cardStates.map((state) => (
                      <span key={state.key} className="flex items-center gap-1.5">
                        <span className={cn('h-2 w-2 rounded-full', state.className)} aria-hidden />
                        <span className="tabular-nums text-foreground">{stateCounts[state.key]}</span>
                        {state.label.toLowerCase()}
                      </span>
                    ))}
                  </div>

                  <div className="hidden w-24 shrink-0 justify-end sm:flex">
                    {studiable ? (
                      <span className="rounded-full bg-primary/10 px-2 py-0.5 text-xs font-medium tabular-nums text-primary">
                        {deckStudyCount(deck)} due
                      </span>
                    ) : (
                      <span className="text-xs text-muted-foreground">All caught up</span>
                    )}
                  </div>

                  {studiable ? (
                    <Button size="sm" className="relative z-10 shrink-0" asChild>
                      <Link to={`/flashcards/${deck.id}/study`}>
                        Study
                      </Link>
                    </Button>
                  ) : (
                    // pointer-events stay on so the click does not fall through to the row link
                    <Button
                      size="sm"
                      variant="outline"
                      className="relative z-10 shrink-0 disabled:pointer-events-auto"
                      disabled
                    >
                      Study
                    </Button>
                  )}
                  <RowActions label={`Actions for ${deck.title}`}>
                    <DropdownMenuItem asChild>
                      <Link to={`/flashcards/${deck.id}`}>
                        <BookOpen className="h-4 w-4 mr-2" />
                        Browse Cards
                      </Link>
                    </DropdownMenuItem>
                    <DropdownMenuItem
                      onClick={() =>
                        setAssigning({
                          kind: 'deck',
                          id: deck.id,
                          title: deck.title,
                          subjectId: deck.subject_id,
                        })
                      }
                    >
                      <FolderOpen className="h-4 w-4 mr-2" />
                      Assign subject
                    </DropdownMenuItem>
                    <DropdownMenuSeparator />
                    <DropdownMenuItem
                      className="text-destructive focus:text-destructive"
                      onClick={() => setDeletingDeckId(deck.id)}
                    >
                      <Trash2 className="h-4 w-4 mr-2" />
                      Delete
                    </DropdownMenuItem>
                  </RowActions>
                </ListRow>
              )
            })}
          </List>
        </section>
      )}

      <AssignSubjectDialog target={assigning} subjects={subjects} onClose={() => setAssigning(null)} />

      <PracticeDialog
        deckIds={selectedDecks.map((d) => d.id)}
        open={showPracticeDialog && selectedDecks.length >= 2}
        onOpenChange={setShowPracticeDialog}
      />

      {/* Delete Confirmation Dialog */}
      <Dialog open={deletingDeckId !== null} onOpenChange={() => setDeletingDeckId(null)}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Delete Deck</DialogTitle>
            <DialogDescription>
              Are you sure you want to delete this deck? This will permanently remove all
              flashcards and study progress. This action cannot be undone.
            </DialogDescription>
          </DialogHeader>
          <DialogFooter>
            <Button variant="outline" onClick={() => setDeletingDeckId(null)}>
              Cancel
            </Button>
            <Button
              variant="destructive"
              onClick={handleDelete}
              disabled={deleteMutation.isPending}
            >
              {deleteMutation.isPending ? 'Deleting...' : 'Delete'}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  )
}
