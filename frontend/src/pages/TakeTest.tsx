import { useState, useEffect, useRef } from 'react'
import { Link, useNavigate, useParams } from 'react-router-dom'
import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query'
import { ArrowLeft, Check, SearchX } from 'lucide-react'
import { Bar } from '@/components/Bar'
import { SignedOutBar } from '@/components/auth/SignedOutBar'
import { Key } from '@/components/flashcards/FlashcardStudy'
import { textButtonClass } from '@/components/List'
import { Button } from '@/components/ui/button'
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog'
import { ApiError, testsApi } from '@/services/api'
import { toast } from '@/components/Toaster'
import { QueryState } from '@/components/QueryState'
import { EmptyState } from '@/components/EmptyState'
import { t } from '@/lib/i18n'
import { cn } from '@/lib/utils'
import { queryKeys } from '@/lib/constants'

export default function TakeTest() {
  const { testId } = useParams<{ testId: string }>()
  const navigate = useNavigate()
  const queryClient = useQueryClient()
  const [currentQuestion, setCurrentQuestion] = useState(0)
  const [showSubmitDialog, setShowSubmitDialog] = useState(false)
  // P3.1 (M2): answers are kept locally — if a save fails, the selection
  // survives and is re-sent with the next answer or on submit
  const [localAnswers, setLocalAnswers] = useState<Record<number, number>>({})
  
  // Track if we've already attempted to start the test to prevent multiple calls
  const hasAttemptedStart = useRef(false)
  // The start with its retries; the server refuses answers before it is done
  const startRequest = useRef<Promise<void> | null>(null)

  const { data: test, isLoading, error, refetch } = useQuery({
    queryKey: queryKeys.test(testId),
    queryFn: () => testsApi.get(parseInt(testId!)),
    enabled: !!testId,
    refetchInterval: false,
  })

  // TanStack Query v5: mutateAsync is referentially stable — the destructured
  // function is what the start effect can depend on
  const { mutateAsync: startTest } = useMutation({
    mutationFn: () => testsApi.start(parseInt(testId!)),
    // P3.1: a few retries only, so a down backend can't loop forever
    retry: 2,
    retryDelay: 500,
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: queryKeys.test(testId) })
    },
  })

  const answerMutation = useMutation({
    mutationFn: async ({ questionId, answer }: { questionId: number; answer: number }) => {
      await startRequest.current
      return testsApi.submitAnswer(parseInt(testId!), questionId, answer)
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: queryKeys.test(testId) })
    },
    onError: () => {
      // M2: the answer stays selected locally and is re-sent later
      toast.error(t.tests.answerFailed)
    },
  })

  const submitMutation = useMutation({
    mutationFn: () => testsApi.submit(parseInt(testId!)),
    onSuccess: async () => {
      // Invalidate and wait for cache to clear before navigating
      await queryClient.invalidateQueries({ queryKey: queryKeys.test(testId) })
      await queryClient.invalidateQueries({ queryKey: queryKeys.tests })
      navigate(`/results/${testId}`, { replace: true })
    },
    onError: () => {
      toast.error(t.tests.submitFailed)
    },
  })

  // Start test if it's generated - with proper guards against multiple calls
  useEffect(() => {
    if (
      test?.status === 'generated' &&
      !hasAttemptedStart.current
    ) {
      hasAttemptedStart.current = true
      startRequest.current = startTest().then(
        () => {},
        (error) => {
          console.error('Failed to start test:', error)
          toast.error(t.tests.startFailed)
        },
      )
    }
  }, [test?.status, startTest])

  // P2.2: navigate away as soon as the test reads as completed — a side
  // effect, so it belongs in an effect, not in the render body. The ref
  // guard keeps StrictMode's double effect invocation from pushing the
  // same route twice.
  const testCompleted = test?.status === 'completed'
  const completedRedirected = useRef(false)
  useEffect(() => {
    if (testCompleted && !completedRedirected.current) {
      completedRedirected.current = true
      navigate(`/results/${testId}`)
    }
  }, [testCompleted, navigate, testId])

  // P4.1: keyboard shortcuts — 1-4 select an answer, Enter goes to the next
  // question (or opens submit on the last one). Active while the test is
  // in progress; re-subscribed each render for a fresh closure.
  useEffect(() => {
    if (showSubmitDialog || !test || test.status !== 'in_progress') return
    const onKey = (e: KeyboardEvent) => {
      const questions = test.questions
      const question = questions[currentQuestion]
      if (!question) return
      if (e.key >= '1' && e.key <= '4') {
        const idx = Number(e.key) - 1
        if (idx < question.choices.length && !answerMutation.isPending) {
          e.preventDefault()
          setLocalAnswers((prev) => ({ ...prev, [question.id]: idx }))
          answerMutation.mutate({ questionId: question.id, answer: idx })
        }
      } else if (e.key === 'Enter') {
        e.preventDefault()
        if (currentQuestion < questions.length - 1) {
          setCurrentQuestion((prev) => prev + 1)
        } else {
          setShowSubmitDialog(true)
        }
      }
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  })

  if (isLoading) {
    return <QueryState loading />
  }

  if (error instanceof ApiError && error.status === 404) {
    return (
      <EmptyState
        icon={SearchX}
        title={t.tests.notFound}
        action={
          <Link to="/tests" className={textButtonClass}>
            {t.tests.toTests}
          </Link>
        }
      />
    )
  }
  if (error || !test) return <QueryState error={error} onRetry={refetch} />

  if (test.status === 'completed') {
    // P2.2: navigation moved into the effect above
    return null
  }

  const questions = test.questions
  const question = questions[currentQuestion]
  // M2: local answer takes precedence — it is the user's latest selection
  const answeredCount = questions.filter(
    (q) => localAnswers[q.id] !== undefined || q.user_answer !== null
  ).length
  const progress = (answeredCount / questions.length) * 100
  const currentAnswer = question ? localAnswers[question.id] ?? question.user_answer : null

  const handleAnswer = (choiceIndex: number) => {
    if (!question) return
    // M2: keep the answer locally so it survives a failed save
    setLocalAnswers((prev) => ({ ...prev, [question.id]: choiceIndex }))
    answerMutation.mutate({ questionId: question.id, answer: choiceIndex })
  }

  const handleSubmitClick = () => {
    setShowSubmitDialog(true)
  }

  const handleConfirmSubmit = async () => {
    setShowSubmitDialog(false)
    // M2: re-send answers whose save failed earlier before submitting
    const unsaved = questions.filter(
      (q) => localAnswers[q.id] !== undefined && q.user_answer !== localAnswers[q.id]
    )
    try {
      for (const q of unsaved) {
        await answerMutation.mutateAsync({ questionId: q.id, answer: localAnswers[q.id] })
      }
    } catch {
      toast.error(t.tests.someUnsaved)
      return
    }
    submitMutation.mutate()
  }

  const isLastQuestion = currentQuestion === questions.length - 1
  const isAnswered = (q: (typeof questions)[number]) => localAnswers[q.id] !== undefined || q.user_answer !== null
  const openCount = questions.length - answeredCount
  const column = 'mx-auto w-full max-w-[46rem] px-5'

  // Focused work: nothing but the test, as when studying
  return (
    <div className="fixed inset-0 z-50 flex flex-col bg-background">
      <header>
        <div className="flex items-center gap-2.5 px-3 py-2 nav:px-5">
          <Link
            to="/tests"
            aria-label={t.tests.leave}
            title={t.tests.leave}
            className="flex h-11 w-11 shrink-0 items-center justify-center rounded-md text-muted-foreground transition-colors hover:text-foreground focus-visible:outline-hidden focus-visible:ring-2 focus-visible:ring-ring"
          >
            <ArrowLeft className="h-5 w-5" strokeWidth={1.75} />
          </Link>
          <h1 className="min-w-0 flex-1 truncate text-base font-medium tracking-normal">
            {test.config_title || t.tests.fallbackName(test.id)}
          </h1>
          <span className="shrink-0 pr-2 text-[13px] text-muted-foreground">
            {t.tests.answered(answeredCount, questions.length)}
          </span>
        </div>
        <Bar percent={progress} label={t.tests.answered(answeredCount, questions.length)} />
      </header>
      <SignedOutBar />

      <div className="min-h-0 flex-1 overflow-y-auto">
        <div className={cn(column, 'pb-8 pt-4 nav:pt-10')}>
          <nav aria-label={t.tests.questions} className="-ml-2 flex flex-wrap">
            {questions.map((q, i) => (
              <button
                key={q.id}
                type="button"
                onClick={() => setCurrentQuestion(i)}
                aria-current={i === currentQuestion ? 'step' : undefined}
                aria-label={t.tests.questionNumber(i + 1, isAnswered(q))}
                className={cn(
                  'h-11 min-w-11 border-b-[3px] transition-colors nav:h-10 nav:min-w-10',
                  'focus-visible:outline-hidden focus-visible:ring-2 focus-visible:ring-ring',
                  i === currentQuestion
                    ? 'border-brand font-semibold'
                    : 'border-transparent text-muted-foreground hover:text-foreground',
                  isAnswered(q) && 'font-semibold text-foreground'
                )}
              >
                {i + 1}
              </button>
            ))}
          </nav>

          {question && (
            <>
              <h2 className="mt-6 text-xl font-semibold leading-snug tracking-[-0.03em] [overflow-wrap:anywhere] nav:text-2xl nav:leading-snug">
                {question.question_text}
              </h2>
              <div className="mt-6 space-y-2" role="radiogroup" aria-label={t.tests.choices}>
                {question.choices.map((choice) => {
                  const selected = currentAnswer === choice.index
                  return (
                    <button
                      key={choice.index}
                      type="button"
                      role="radio"
                      aria-checked={selected}
                      onClick={() => handleAnswer(choice.index)}
                      disabled={answerMutation.isPending}
                      className={cn(
                        'flex min-h-[3.25rem] w-full items-center gap-4 rounded-lg border px-4 py-3 text-left transition-colors',
                        'focus-visible:outline-hidden focus-visible:ring-2 focus-visible:ring-ring',
                        selected
                          ? 'border-input bg-secondary font-medium shadow-[inset_3px_0_0_var(--accent)]'
                          : 'border-input hover:bg-secondary'
                      )}
                    >
                      <span className="shrink-0 text-muted-foreground">
                        {String.fromCharCode(65 + choice.index)}
                      </span>
                      <span className="flex-1 [overflow-wrap:anywhere]">{choice.text}</span>
                      {question.user_answer === choice.index && (
                        <Check className="h-4 w-4 shrink-0 text-brand" role="img" aria-label={t.tests.savedAnswer} />
                      )}
                      {choice.index < 4 && <Key>{choice.index + 1}</Key>}
                    </button>
                  )
                })}
              </div>
            </>
          )}
        </div>
      </div>

      <footer className={cn(column, 'pb-[calc(1.25rem+env(safe-area-inset-bottom))] pt-3 nav:pb-8')}>
        <div className="flex flex-wrap items-center gap-x-5 gap-y-2">
          {!isLastQuestion && (
            <Button onClick={() => setCurrentQuestion((prev) => prev + 1)}>
              {t.tests.next}
            </Button>
          )}
          <Button
            variant={isLastQuestion ? 'default' : 'outline'}
            onClick={handleSubmitClick}
            disabled={submitMutation.isPending}
          >
            {t.tests.submit}
          </Button>
          <button
            type="button"
            className={textButtonClass}
            onClick={() => setCurrentQuestion((prev) => Math.max(0, prev - 1))}
            disabled={currentQuestion === 0}
          >
            {t.tests.previous}
          </button>
        </div>
      </footer>

      <Dialog open={showSubmitDialog} onOpenChange={setShowSubmitDialog}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>{t.tests.submitTitle}</DialogTitle>
            <DialogDescription>
              {openCount > 0 && <span className="mb-2 block text-warning">{t.tests.submitOpen(openCount)}</span>}
              {t.tests.submitText(answeredCount, questions.length)}
            </DialogDescription>
          </DialogHeader>
          <DialogFooter>
            <Button variant="outline" onClick={() => setShowSubmitDialog(false)}>
              {t.tests.keepGoing}
            </Button>
            <Button onClick={handleConfirmSubmit}>{t.tests.submit}</Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  )
}
