import { useState, type ReactNode } from 'react'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { ClipboardList, Layers, MoreHorizontal, Pencil, Plus, SearchX, Trash2 } from 'lucide-react'
import { Link, useNavigate, useParams } from 'react-router-dom'
import { ConfirmDialog } from '@/components/ConfirmDialog'
import { EmptyState } from '@/components/EmptyState'
import { LinkRow, List, ListRow, RowActions, RowText, rowLinkClass, textButtonClass } from '@/components/List'
import { PageHeader, SectionHeader } from '@/components/PageHeader'
import { QueryState } from '@/components/QueryState'
import { toast } from '@/components/Toaster'
import { Button } from '@/components/ui/button'
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu'
import { queryKeys } from '@/lib/constants'
import { deckIsStudiable, deckStudyCount } from '@/lib/decks'
import { t } from '@/lib/i18n'
import { useLectureEditor } from '@/lib/lectureEditor'
import { MAX_MIXED_DECKS, studyTargetOf, studyTargetPath } from '@/lib/studyTarget'
import { cn, formatDay, formatWhen } from '@/lib/utils'
import { ApiError, documentsApi, lecturesApi, settingsApi, subjectsApi, testsApi } from '@/services/api'
import type { FlashcardDeckInSubject, LectureListItem, TestConfigInSubject } from '@/types'
import AddToExistingDialog from './AddToExistingDialog'
import CreateSubjectDialog from './CreateSubjectDialog'

type Deleting =
  | { kind: 'subject' }
  | { kind: 'test'; test: TestConfigInSubject }
  | { kind: 'lecture'; lecture: LectureListItem }

export default function SubjectDetail() {
  const { subjectId } = useParams<{ subjectId: string }>()
  const id = Number(subjectId)
  const navigate = useNavigate()
  const queryClient = useQueryClient()
  const { openLecture, discardLecture } = useLectureEditor()

  const [adding, setAdding] = useState<
    { type: 'test'; item: TestConfigInSubject } | { type: 'deck'; item: FlashcardDeckInSubject } | null
  >(null)
  const [editing, setEditing] = useState(false)
  const [deleting, setDeleting] = useState<Deleting | null>(null)

  const { data: subject, isLoading, error, refetch } = useQuery({
    queryKey: queryKeys.subject(id),
    queryFn: () => subjectsApi.get(id),
  })
  const lecturesQuery = useQuery({ queryKey: queryKeys.lectures(id), queryFn: () => lecturesApi.list(id) })
  const lectures = lecturesQuery.data ?? []
  const { data: settings } = useQuery({ queryKey: queryKeys.settings, queryFn: settingsApi.get })
  const { data: documents = [] } = useQuery({ queryKey: queryKeys.documents, queryFn: documentsApi.list })
  // The list has the values for the edit dialog
  const { data: subjects = [] } = useQuery({ queryKey: queryKeys.subjects, queryFn: subjectsApi.list })

  const createLecture = useMutation({
    mutationFn: () => lecturesApi.create(id, t.notes.newTitle(formatDay(new Date()))),
    onSuccess: (lecture) => {
      queryClient.invalidateQueries({ queryKey: queryKeys.lectures(id) })
      void openLecture({ id: lecture.id, subjectId: id, subjectTitle: subject?.title ?? '' })
    },
    onError: (err) => toast.error(err.message || t.notes.createFailed),
  })

  const remove = useMutation({
    mutationFn: async (target: Deleting) => {
      if (target.kind === 'subject') await subjectsApi.delete(id, false)
      else if (target.kind === 'test') await testsApi.deleteConfig(target.test.id)
      else await lecturesApi.delete(target.lecture.id)
    },
    onSuccess: (_, target) => {
      if (target.kind === 'lecture') {
        discardLecture(target.lecture.id)
        queryClient.removeQueries({ queryKey: queryKeys.lecture(target.lecture.id) })
        queryClient.invalidateQueries({ queryKey: queryKeys.lectures(id) })
      } else {
        queryClient.invalidateQueries({ queryKey: queryKeys.subjects })
        queryClient.invalidateQueries({ queryKey: queryKeys.tests })
        queryClient.invalidateQueries({ queryKey: queryKeys.flashcardDecks })
      }
      if (target.kind === 'test') queryClient.invalidateQueries({ queryKey: queryKeys.subject(id) })
      setDeleting(null)
      if (target.kind === 'subject') navigate('/subjects', { replace: true })
    },
    onError: (err, target) => {
      const fallback = {
        subject: t.subjects.deleteFailed,
        test: t.subjects.testDeleteFailed,
        lecture: t.notes.deleteFailed,
      }
      toast.error(err.message || fallback[target.kind])
    },
  })

  if (error instanceof ApiError && error.status === 404) {
    return (
      <EmptyState
        icon={SearchX}
        title={t.subjects.notFound}
        description={t.subjects.notFoundText}
        action={
          <Link to="/subjects" className={textButtonClass}>
            {t.nav.subjects}
          </Link>
        }
      />
    )
  }
  if (isLoading || error || !subject) {
    return <QueryState loading={isLoading} error={error} onRetry={refetch} />
  }

  // Created in the regular wizards with this subject pre-selected
  const newTest = `/create?subject=${id}`
  const newDeck = `/flashcards/create?subject=${id}`
  const defaultDocuments = documents.filter((doc) => subject.document_ids?.includes(doc.id))
  const dueDecks = subject.flashcard_decks.filter(deckIsStudiable)
  const due = dueDecks.reduce((sum, deck) => sum + deckStudyCount(deck), 0)
  const target = studyTargetOf(dueDecks.map((deck) => deck.id).slice(0, MAX_MIXED_DECKS))
  const progress = [
    subject.total_cards > 0 && t.subjects.mastered(subject.mastered_cards, subject.total_cards),
    subject.average_score !== null && t.subjects.average(Math.round(subject.average_score)),
  ].filter(Boolean)

  const addButton = (label: string, name: string, onClick: () => void, disabled = false) => (
    <button type="button" className={textButtonClass} aria-label={name} onClick={onClick} disabled={disabled}>
      <Plus className="h-[18px] w-[18px]" strokeWidth={1.75} aria-hidden />
      {label}
    </button>
  )
  const empty = (text: string) => <p className="max-w-[55ch] py-2 text-muted-foreground">{text}</p>

  const confirm = (): { title: string; text: string; action: string } => {
    switch (deleting?.kind) {
      case 'test':
        return {
          title: t.subjects.testDeleteTitle(deleting.test.title),
          text: t.subjects.testDeleteText,
          action: t.delete,
        }
      case 'lecture':
        return {
          title: t.notes.deleteTitle(deleting.lecture.title),
          text: t.notes.deleteText,
          action: t.delete,
        }
      default:
        return {
          title: t.subjects.deleteTitle(subject.title),
          text: t.subjects.deleteText,
          action: t.subjects.delete,
        }
    }
  }

  return (
    <div>
      <PageHeader
        back={{ to: '/subjects', label: t.nav.subjects }}
        title={subject.title}
        description={
          <>
            {progress.join(', ')}
            {subject.description && <span className="mt-1.5 block">{subject.description}</span>}
          </>
        }
        actions={
          <DropdownMenu>
            <DropdownMenuTrigger asChild>
              <Button
                variant="ghost"
                size="icon"
                className="-mr-2.5 text-muted-foreground hover:text-foreground"
                aria-label={t.subjects.more}
              >
                <MoreHorizontal className="h-5 w-5" strokeWidth={1.75} />
              </Button>
            </DropdownMenuTrigger>
            <DropdownMenuContent align="end" className="min-w-[12rem]">
              <DropdownMenuItem onClick={() => setEditing(true)}>
                <Pencil className="mr-2 h-4 w-4" />
                {t.subjects.edit}
              </DropdownMenuItem>
              <DropdownMenuSeparator />
              <DropdownMenuItem
                className="text-destructive focus:text-destructive"
                onClick={() => setDeleting({ kind: 'subject' })}
              >
                <Trash2 className="mr-2 h-4 w-4" />
                {t.subjects.delete}
              </DropdownMenuItem>
            </DropdownMenuContent>
          </DropdownMenu>
        }
      />

      {target && (
        <Button asChild className="mt-6">
          <Link to={studyTargetPath(target)}>{t.decks.studyCount(due)}</Link>
        </Button>
      )}

      <Section
        title={t.notes.title}
        action={addButton(
          t.notes.add,
          t.notes.addLabel,
          () => createLecture.mutate(),
          createLecture.isPending
        )}
      >
        {lecturesQuery.error ? (
          <QueryState error={lecturesQuery.error} onRetry={() => lecturesQuery.refetch()} />
        ) : lectures.length === 0 ? (
          lecturesQuery.data && empty(t.notes.empty)
        ) : (
          <List>
            {lectures.map((lecture) => (
              <ListRow key={lecture.id} interactive>
                <RowText
                  title={
                    <button
                      type="button"
                      onClick={() => void openLecture({ id: lecture.id, subjectId: id, subjectTitle: subject.title })}
                      className={cn('text-left', rowLinkClass)}
                    >
                      {lecture.title}
                    </button>
                  }
                  details={[
                    t.notes.words(lecture.word_count),
                    t.notes.edited(formatWhen(lecture.updated_at)),
                    lecture.formatted_at && t.notes.formatted,
                  ]
                    .filter(Boolean)
                    .join(', ')}
                />
                <RowActions label={t.moreFor(lecture.title)}>
                  <DropdownMenuItem asChild>
                    <Link to={`${newDeck}&lecture=${lecture.id}`}>
                      <Layers className="mr-2 h-4 w-4" />
                      {t.notes.makeCards}
                    </Link>
                  </DropdownMenuItem>
                  <DropdownMenuItem asChild>
                    <Link to={`${newTest}&lecture=${lecture.id}`}>
                      <ClipboardList className="mr-2 h-4 w-4" />
                      {t.notes.makeTest}
                    </Link>
                  </DropdownMenuItem>
                  <DropdownMenuSeparator />
                  <DropdownMenuItem
                    className="text-destructive focus:text-destructive"
                    onClick={() => setDeleting({ kind: 'lecture', lecture })}
                  >
                    <Trash2 className="mr-2 h-4 w-4" />
                    {t.delete}
                  </DropdownMenuItem>
                </RowActions>
              </ListRow>
            ))}
          </List>
        )}
      </Section>

      <Section
        title={t.subjects.decks}
        action={addButton(t.subjects.addDeck, t.subjects.newDeck, () => navigate(newDeck))}
      >
        {subject.flashcard_decks.length === 0 ? (
          empty(t.subjects.noDecks)
        ) : (
          <List>
            {subject.flashcard_decks.map((deck) => (
              <ListRow key={deck.id} interactive>
                <RowText
                  title={
                    <Link to={`/flashcards/${deck.id}`} className={rowLinkClass}>
                      {deck.title}
                    </Link>
                  }
                  details={t.count.cards(deck.total_cards)}
                />
                {deckIsStudiable(deck) && (
                  <Link
                    to={`/flashcards/${deck.id}/study`}
                    aria-label={t.decks.studyLabel(deck.title, deckStudyCount(deck))}
                    className={cn(
                      textButtonClass,
                      'relative z-10 shrink-0 font-semibold text-brand hover:text-brand'
                    )}
                  >
                    {t.decks.studyCount(deckStudyCount(deck))}
                  </Link>
                )}
                <RowActions label={t.moreFor(deck.title)}>
                  <DropdownMenuItem onClick={() => setAdding({ type: 'deck', item: deck })}>
                    <Plus className="mr-2 h-4 w-4" />
                    {t.subjects.addCards}
                  </DropdownMenuItem>
                </RowActions>
              </ListRow>
            ))}
          </List>
        )}
      </Section>

      <Section
        title={t.subjects.tests}
        action={addButton(t.subjects.addTest, t.subjects.newTest, () => navigate(newTest))}
      >
        {subject.test_configs.length === 0 ? (
          empty(t.subjects.noTests)
        ) : (
          <List>
            {subject.test_configs.map((test) => (
              <ListRow key={test.id}>
                <RowText
                  title={test.title}
                  details={[
                    t.count.questions(test.num_questions),
                    test.tests_taken > 0 && t.subjects.taken(test.tests_taken),
                    test.best_score !== null && t.subjects.best(test.best_score),
                  ]
                    .filter(Boolean)
                    .join(', ')}
                />
                <RowActions label={t.moreFor(test.title)}>
                  <DropdownMenuItem onClick={() => setAdding({ type: 'test', item: test })}>
                    <Plus className="mr-2 h-4 w-4" />
                    {t.subjects.addQuestions}
                  </DropdownMenuItem>
                  <DropdownMenuSeparator />
                  <DropdownMenuItem
                    className="text-destructive focus:text-destructive"
                    onClick={() => setDeleting({ kind: 'test', test })}
                  >
                    <Trash2 className="mr-2 h-4 w-4" />
                    {t.delete}
                  </DropdownMenuItem>
                </RowActions>
              </ListRow>
            ))}
          </List>
        )}
      </Section>

      <div className="mt-6">
        <LinkRow
          to="/documents"
          title={t.subjects.documents}
          value={defaultDocuments.map((doc) => doc.title).join(', ') || t.subjects.noDocuments}
        />
      </div>

      {adding && (
        <AddToExistingDialog
          onClose={() => setAdding(null)}
          subjectId={id}
          type={adding.type}
          item={adding.item}
          defaultAiModelId={subject.ai_model_id ?? settings?.default_ai_model_id ?? null}
        />
      )}
      <CreateSubjectDialog
        open={editing}
        onClose={() => {
          setEditing(false)
          queryClient.invalidateQueries({ queryKey: queryKeys.subject(id) })
        }}
        editingSubject={subjects.find((other) => other.id === id)}
      />
      <ConfirmDialog
        open={deleting !== null}
        {...confirm()}
        pending={remove.isPending}
        onConfirm={() => deleting && remove.mutate(deleting)}
        onClose={() => setDeleting(null)}
      />
    </div>
  )
}

function Section({ title, action, children }: { title: string; action: ReactNode; children: ReactNode }) {
  return (
    <section className="mt-8">
      <SectionHeader title={title} action={action} />
      {children}
    </section>
  )
}
