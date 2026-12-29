import { useEffect, useRef, useState, type FormEvent, type TouchEvent } from 'react'
import { useMutation } from '@tanstack/react-query'
import { AlertCircle, BookOpen, Info, RotateCw, SendHorizontal, Sparkles, X } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { ApiError, flashcardsApi } from '@/services/api'
import { cn } from '@/lib/utils'
import type { ChatMessage, ExplanationMaterial } from '@/types'

// The backend accepts at most 30 chat messages per follow-up request
const MAX_CHAT_MESSAGES = 30
// Swipe distance (px) that closes the bottom sheet on phones
const SWIPE_CLOSE_PX = 80

/** Readable message for a failed explanation or follow-up request. */
export function explanationErrorMessage(error: unknown): string {
  if (error instanceof ApiError) return error.message
  return "Couldn't reach Scio. Check your connection, then try again."
}

const WITHOUT_MATERIAL: Record<Exclude<ExplanationMaterial, 'used'>, string> = {
  too_large:
    'Explained without your material – it is too large for the verification model. Check details against your notes.',
  none: 'Explained without your material – this deck has no documents or lecture notes.',
}

interface ExplanationPanelProps {
  cardId: number
  open: boolean
  /** Offline: no new AI requests (the shown text stays readable). */
  disabled: boolean
  onClose: () => void
}

/**
 * AI explanation of the current card plus a throw-away follow-up chat.
 * Side panel next to the card from md up, bottom sheet on phones. Mounted
 * once per card (keyed by the card), so closing and reopening keeps the
 * chat and the next card starts empty.
 */
export function ExplanationPanel({ cardId, open, disabled, onClose }: ExplanationPanelProps) {
  const explain = useMutation({
    mutationFn: (regenerate: boolean) => flashcardsApi.explainCard(cardId, regenerate),
  })
  const { mutate: requestExplanation } = explain
  const lastRegenerate = useRef(false)

  // One request per mounted card; the ref keeps StrictMode's double effect
  // from asking the AI twice (a first explanation costs money)
  const requested = useRef(false)
  useEffect(() => {
    if (requested.current) return
    requested.current = true
    requestExplanation(false)
  }, [requestExplanation])

  const runExplain = (regenerate: boolean) => {
    lastRegenerate.current = regenerate
    requestExplanation(regenerate)
  }

  const [messages, setMessages] = useState<ChatMessage[]>([])
  const [draft, setDraft] = useState('')
  const ask = useMutation({
    mutationFn: (chat: ChatMessage[]) => flashcardsApi.askAboutCard(cardId, chat),
    onSuccess: (data) => setMessages((prev) => [...prev, { role: 'assistant', content: data.answer }]),
  })

  const send = (e: FormEvent) => {
    e.preventDefault()
    const question = draft.trim()
    if (!question || ask.isPending) return
    const chat: ChatMessage[] = [...messages, { role: 'user', content: question }]
    setMessages(chat)
    setDraft('')
    ask.mutate(chat)
  }

  // Keep the newest message in view
  const bodyRef = useRef<HTMLDivElement>(null)
  useEffect(() => {
    bodyRef.current?.scrollTo({ top: bodyRef.current.scrollHeight, behavior: 'smooth' })
  }, [messages.length, ask.isPending])

  // Phones: swipe the sheet down to close it
  const touchStartY = useRef<number | null>(null)
  const [dragY, setDragY] = useState(0)
  const onTouchStart = (e: TouchEvent) => {
    touchStartY.current = e.touches[0].clientY
  }
  const onTouchMove = (e: TouchEvent) => {
    if (touchStartY.current === null) return
    setDragY(Math.max(0, e.touches[0].clientY - touchStartY.current))
  }
  const onTouchEnd = () => {
    if (dragY > SWIPE_CLOSE_PX) onClose()
    touchStartY.current = null
    setDragY(0)
  }

  const result = explain.data
  const chatFull = messages.length >= MAX_CHAT_MESSAGES - 1
  const canAsk = !!result && !disabled && !ask.isPending && !chatFull

  return (
    <>
      {/* Phones: dimmed study view behind the sheet; tapping it closes */}
      <div
        className={cn('fixed inset-0 z-[55] bg-black/40 md:hidden', !open && 'hidden')}
        onClick={onClose}
        aria-hidden
      />
      <aside
        aria-label="AI explanation"
        className={cn(
          open ? 'flex' : 'hidden',
          'fixed inset-x-0 bottom-0 z-[60] h-[75dvh] flex-col rounded-t-2xl border-t bg-card shadow-2xl',
          'md:static md:z-auto md:h-auto md:w-[22rem] md:shrink-0 md:rounded-none md:border-l md:border-t-0 md:shadow-none',
          dragY === 0 && 'transition-transform',
        )}
        style={dragY ? { transform: `translateY(${dragY}px)` } : undefined}
      >
        <div onTouchStart={onTouchStart} onTouchMove={onTouchMove} onTouchEnd={onTouchEnd}>
          <div className="mx-auto mt-2 h-1 w-9 rounded-full bg-input md:hidden" aria-hidden />
          <div className="flex items-center gap-2 border-b px-4 py-2.5">
            <Sparkles className="h-4 w-4 text-brand" aria-hidden />
            <h2 className="text-sm font-semibold">Explanation</h2>
            <Button
              variant="ghost"
              size="icon"
              className="ml-auto h-8 w-8 text-muted-foreground"
              onClick={onClose}
              aria-label="Close explanation"
            >
              <X className="h-4 w-4" />
            </Button>
          </div>
        </div>

        <div ref={bodyRef} className="flex min-h-0 flex-1 flex-col gap-3 overflow-y-auto p-4">
          {explain.isPending && (
            <div className="space-y-2.5" role="status">
              {['w-11/12', 'w-full', 'w-4/5', 'w-5/6'].map((width) => (
                <div key={width} className={cn('h-2.5 animate-pulse rounded bg-muted', width)} />
              ))}
              <p className="pt-1 text-xs text-muted-foreground">Reading your deck material…</p>
            </div>
          )}

          {explain.isError && (
            <div className="space-y-3">
              <ErrorBox message={explanationErrorMessage(explain.error)} />
              <Button
                variant="outline"
                size="sm"
                onClick={() => runExplain(lastRegenerate.current)}
                disabled={disabled}
              >
                <RotateCw className="mr-2 h-3.5 w-3.5" />
                Try again
              </Button>
            </div>
          )}

          {result && !explain.isPending && (
            <>
              {result.material !== 'used' && (
                <p className="flex gap-2 rounded-lg border border-warning/30 bg-warning/10 px-3 py-2 text-xs leading-relaxed text-warning">
                  <Info className="mt-0.5 h-3.5 w-3.5 shrink-0" aria-hidden />
                  {WITHOUT_MATERIAL[result.material]}
                </p>
              )}
              <p className="whitespace-pre-line text-sm leading-relaxed">{result.explanation}</p>
              <div className="flex items-center justify-between gap-2 text-xs text-muted-foreground">
                {result.material === 'used' ? (
                  <span className="flex items-center gap-1.5">
                    <BookOpen className="h-3.5 w-3.5" aria-hidden />
                    From your deck material
                  </span>
                ) : (
                  <span />
                )}
                <button
                  type="button"
                  className="flex items-center gap-1 rounded text-brand underline underline-offset-4 focus-visible:outline-hidden focus-visible:ring-2 focus-visible:ring-ring disabled:pointer-events-none disabled:opacity-50"
                  onClick={() => runExplain(true)}
                  disabled={disabled}
                >
                  <RotateCw className="h-3 w-3" aria-hidden />
                  Explain again
                </button>
              </div>
            </>
          )}

          {(messages.length > 0 || ask.isPending) && <div className="h-px shrink-0 bg-border" />}

          {messages.map((message, index) => (
            <p
              key={index}
              className={cn(
                'max-w-[88%] whitespace-pre-line rounded-xl px-3 py-2 text-sm leading-relaxed',
                message.role === 'user'
                  ? 'self-end rounded-br-sm bg-brand text-brand-foreground'
                  : 'self-start rounded-bl-sm bg-muted',
              )}
            >
              {message.content}
            </p>
          ))}

          {ask.isPending && (
            <div className="flex gap-1 self-start rounded-xl bg-muted px-3 py-3" role="status" aria-label="Answering">
              {[0, 150, 300].map((delay) => (
                <span
                  key={delay}
                  className="h-1.5 w-1.5 animate-bounce rounded-full bg-muted-foreground/60"
                  style={{ animationDelay: `${delay}ms` }}
                />
              ))}
            </div>
          )}

          {ask.isError && (
            <div className="space-y-3">
              <ErrorBox message={explanationErrorMessage(ask.error)} />
              <Button variant="outline" size="sm" onClick={() => ask.mutate(messages)} disabled={disabled}>
                <RotateCw className="mr-2 h-3.5 w-3.5" />
                Try again
              </Button>
            </div>
          )}
        </div>

        <form onSubmit={send} className="border-t px-3 pb-[max(0.75rem,env(safe-area-inset-bottom))] pt-3">
          <div className="flex items-center gap-2">
            <Input
              value={draft}
              onChange={(e) => setDraft(e.target.value)}
              placeholder="Ask a follow-up question…"
              aria-label="Follow-up question"
              maxLength={4000}
              disabled={!result || disabled || chatFull}
              className="h-9"
            />
            <Button type="submit" size="icon" className="h-9 w-9 shrink-0" disabled={!canAsk || !draft.trim()} aria-label="Send question">
              <SendHorizontal className="h-4 w-4" />
            </Button>
          </div>
          <p className="mt-1.5 text-[11px] text-muted-foreground">
            {chatFull
              ? 'This chat is full. Move on or reopen the card later for a fresh chat.'
              : 'The chat clears when you move to the next card.'}
          </p>
        </form>
      </aside>
    </>
  )
}

function ErrorBox({ message }: { message: string }) {
  return (
    <p
      className="flex gap-2 rounded-lg border border-destructive/40 bg-destructive/5 px-3 py-2 text-xs leading-relaxed text-destructive"
      role="alert"
    >
      <AlertCircle className="mt-0.5 h-3.5 w-3.5 shrink-0" aria-hidden />
      {message}
    </p>
  )
}
