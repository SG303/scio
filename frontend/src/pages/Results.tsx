import { useParams, useNavigate, Link } from 'react-router-dom'
import { useState } from 'react'
import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query'
import { Loader2, SearchX } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog'
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select'
import { toast } from '@/components/Toaster'
import { QueryState } from '@/components/QueryState'
import { PageHeader, SectionHeader } from '@/components/PageHeader'
import { textButtonClass } from '@/components/List'
import { EmptyState } from '@/components/EmptyState'
import { testsApi, flashcardsApi } from '@/services/api'
import { t } from '@/lib/i18n'
import { cn, formatDay, getScoreColor } from '@/lib/utils'
import { queryKeys } from '@/lib/constants'

interface VerificationResult {
  status: 'likely_ok' | 'potential_issue'
  confidence: 'high' | 'medium' | 'low'
  analysis: string
}

export default function Results() {
  const { testId } = useParams<{ testId: string }>()
  const navigate = useNavigate()
  const queryClient = useQueryClient()

  const [verificationResults, setVerificationResults] = useState<Record<number, VerificationResult>>({})
  const [verifying, setVerifying] = useState<Record<number, boolean>>({})
  const [showFlashcardDialog, setShowFlashcardDialog] = useState(false)
  const [selectedDeckId, setSelectedDeckId] = useState<string>('new')
  const [newDeckTitle, setNewDeckTitle] = useState('')

  // Fetch existing decks for the dropdown
  const { data: existingDecks = [] } = useQuery({
    queryKey: queryKeys.flashcardDecks,
    queryFn: flashcardsApi.listDecks,
    enabled: showFlashcardDialog,
  })

  // Mutation to create flashcards from test
  const createFlashcardsMutation = useMutation({
    mutationFn: () =>
      flashcardsApi.createFromTest(parseInt(testId!), {
        deck_id: selectedDeckId !== 'new' ? parseInt(selectedDeckId) : undefined,
        deck_title: selectedDeckId === 'new' ? newDeckTitle : undefined,
        wrong_only: true,
      }),
    onSuccess: (data) => {
      queryClient.invalidateQueries({ queryKey: queryKeys.flashcardDecks })
      // P3.2: cards were added to an existing deck — its card list must be
      // fresh when the user opens it right after
      queryClient.invalidateQueries({ queryKey: queryKeys.flashcardCards(data.deck_id) })
      setShowFlashcardDialog(false)
      navigate(`/flashcards/${data.deck_id}`)
    },
    onError: (err) => {
      toast.error(err instanceof Error ? err.message : t.results.createFailed)
    },
  })

  const handleCreateFlashcards = () => {
    if (selectedDeckId === 'new' && !newDeckTitle.trim()) return
    createFlashcardsMutation.mutate()
  }

  const handleVerify = async (questionId: number) => {
    if (verifying[questionId]) return

    setVerifying(prev => ({ ...prev, [questionId]: true }))
    try {
      const result = await testsApi.verifyQuestion(parseInt(testId!), questionId)
      setVerificationResults(prev => ({ ...prev, [questionId]: result }))
    } catch (error) {
      toast.error(error instanceof Error ? error.message : t.results.verifyFailed)
    } finally {
      setVerifying(prev => ({ ...prev, [questionId]: false }))
    }
  }

  const { data: test, isLoading } = useQuery({
    queryKey: queryKeys.test(testId),
    queryFn: () => testsApi.get(parseInt(testId!)),
    enabled: !!testId,
    staleTime: 0, // Always fetch fresh data for results
  })

  if (isLoading) {
    return <QueryState loading />
  }

  if (!test || test.status !== 'completed') {
    return (
      <EmptyState
        icon={SearchX}
        title={t.results.notFound}
        action={
          <Link to="/tests" className={textButtonClass}>
            {t.tests.toTests}
          </Link>
        }
      />
    )
  }

  const score = test.score || 0
  const correctCount = test.correct_answers || 0
  const totalQuestions = test.total_questions
  const incorrectCount = totalQuestions - correctCount
  const name = test.config_title || t.tests.fallbackName(test.id)

  return (
    <div>
      <PageHeader back={{ to: '/tests', label: t.nav.tests }} title={name} />

      <p className="mt-7 flex flex-wrap items-baseline gap-x-4 gap-y-1">
        <span className={cn('text-[5rem] font-semibold leading-[0.9] tracking-[-0.07em]', getScoreColor(score))}>
          {score}
          <span className="ml-1 text-[3rem]">%</span>
        </span>
        <span className="text-xl text-muted-foreground">{scoreWord(score)}</span>
      </p>
      <p className="mt-4 text-muted-foreground">
        {t.results.correctOf(correctCount, totalQuestions)}
        {test.completed_at && `, ${formatDay(test.completed_at)}`}
      </p>
      <div className="mt-6 flex flex-wrap items-center gap-x-5 gap-y-2">
        {incorrectCount > 0 && (
          <Button onClick={() => setShowFlashcardDialog(true)}>{t.results.makeCards(incorrectCount)}</Button>
        )}
        <Link to="/create" className={textButtonClass}>
          {t.tests.add}
        </Link>
      </div>

      <section className="mt-10">
        <SectionHeader title={t.results.review} />
        <div className="mt-2 space-y-10">
          {test.questions.map((question, index) => {
            const verification = verificationResults[question.id]
            const tone = question.is_correct ? 'text-success' : 'text-destructive'
            return (
              <article key={question.id}>
                <p className={cn('text-[13px] font-medium', tone)}>
                  {index + 1}. {question.is_correct ? t.results.correct : t.results.incorrect}
                  {question.user_answer === null && `, ${t.results.notAnswered}`}
                </p>
                <h3 className="mt-1 text-lg font-semibold leading-snug tracking-[-0.03em] [overflow-wrap:anywhere]">
                  {question.question_text}
                </h3>
                <ul className="mt-3 space-y-0.5">
                  {question.choices.map((choice) => {
                    const isCorrect = choice.index === question.correct_answer
                    const isUserAnswer = choice.index === question.user_answer
                    return (
                      <li
                        key={choice.index}
                        className={cn(
                          'flex gap-3 py-1',
                          isCorrect && 'font-medium text-success',
                          isUserAnswer && !isCorrect && 'font-medium text-destructive',
                          !isCorrect && !isUserAnswer && 'text-muted-foreground'
                        )}
                      >
                        <span className="shrink-0">{String.fromCharCode(65 + choice.index)}</span>
                        <span className="min-w-0 flex-1 [overflow-wrap:anywhere]">
                          {choice.text}
                          {(isCorrect || isUserAnswer) && (
                            <span className="block text-[13px] font-normal">
                              {isUserAnswer ? t.results.yourAnswer : t.results.correctAnswer}
                            </span>
                          )}
                        </span>
                      </li>
                    )
                  })}
                </ul>
                {question.explanation && (
                  <p className="mt-3 max-w-[65ch] text-[15px] leading-[1.6] tracking-[-0.03em]">
                    {question.explanation}
                  </p>
                )}
                {verification ? (
                  <div className="mt-3 max-w-[65ch]">
                    <p
                      className={cn(
                        'font-medium',
                        verification.status === 'likely_ok' ? 'text-success' : 'text-warning'
                      )}
                    >
                      {verification.status === 'likely_ok' ? t.results.verifiedOk : t.results.verifiedIssue}
                    </p>
                    <p className="mt-1 text-[15px] leading-[1.6] tracking-[-0.03em] text-muted-foreground">
                      {verification.analysis}
                    </p>
                  </div>
                ) : (
                  <button
                    type="button"
                    className={textButtonClass}
                    onClick={() => handleVerify(question.id)}
                    disabled={verifying[question.id]}
                  >
                    {verifying[question.id] ? t.results.verifying : t.results.verify}
                  </button>
                )}
              </article>
            )
          })}
        </div>
      </section>

      <Dialog open={showFlashcardDialog} onOpenChange={setShowFlashcardDialog}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>{t.results.makeCards(incorrectCount)}</DialogTitle>
            <DialogDescription>{t.results.dialogText}</DialogDescription>
          </DialogHeader>
          <div className="space-y-4">
            <div className="space-y-2">
              <Label htmlFor="deck">{t.results.addTo}</Label>
              <Select value={selectedDeckId} onValueChange={setSelectedDeckId}>
                <SelectTrigger id="deck">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="new">{t.results.newDeck}</SelectItem>
                  {existingDecks.map((deck) => (
                    <SelectItem key={deck.id} value={String(deck.id)}>
                      {t.create.deckOption(deck.title, deck.total_cards)}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
            {selectedDeckId === 'new' && (
              <div className="space-y-2">
                <Label htmlFor="deck-title">{t.results.newDeckName}</Label>
                <Input
                  id="deck-title"
                  value={newDeckTitle}
                  onChange={(e) => setNewDeckTitle(e.target.value)}
                  placeholder={t.results.newDeckPlaceholder(name)}
                />
              </div>
            )}
          </div>
          <DialogFooter>
            <Button variant="outline" onClick={() => setShowFlashcardDialog(false)}>
              {t.cancel}
            </Button>
            <Button
              onClick={handleCreateFlashcards}
              disabled={createFlashcardsMutation.isPending || (selectedDeckId === 'new' && !newDeckTitle.trim())}
            >
              {createFlashcardsMutation.isPending && <Loader2 className="mr-2 h-4 w-4 animate-spin" />}
              {t.results.createCards(incorrectCount)}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  )
}

function scoreWord(score: number): string {
  if (score >= 90) return t.results.excellent
  if (score >= 80) return t.results.great
  if (score >= 70) return t.results.good
  if (score >= 60) return t.results.ok
  return t.results.more
}
