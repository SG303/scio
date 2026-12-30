import { useEffect, useRef, useState, type FormEvent, type TouchEvent } from 'react'
import { useMutation } from '@tanstack/react-query'
import { SendHorizontal, X } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { textButtonClass } from '@/components/List'
import { t } from '@/lib/i18n'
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
  return t.unreachable
}

const withoutMaterial = (material: Exclude<ExplanationMaterial, 'used'>): string =>
  material === 'too_large' ? t.explain.tooLarge : t.explain.noMaterial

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
        aria-label={t.explain.label}
        className={cn(
          open ? 'flex' : 'hidden',
          'fixed inset-x-0 bottom-0 z-[60] h-[75dvh] flex-col rounded-t-[20px] bg-popover shadow-2xl',
          'md:static md:z-auto md:h-auto md:w-[22rem] md:shrink-0 md:rounded-none md:shadow-none nav:w-[25rem]',
          dragY === 0 && 'transition-transform',
        )}
        style={dragY ? { transform: `translateY(${dragY}px)` } : undefined}
      >
        <div onTouchStart={onTouchStart} onTouchMove={onTouchMove} onTouchEnd={onTouchEnd}>
          <div className="mx-auto mt-2 h-1 w-9 rounded-full bg-input md:hidden" aria-hidden />
          <div className="flex items-center gap-2 px-5 pt-3">
            <h2 className="text-lg font-semibold">{t.explain.title}</h2>
            <Button
              variant="ghost"
              size="icon"
              className="-mr-2.5 ml-auto text-muted-foreground"
              onClick={onClose}
              aria-label={t.explain.close}
            >
              <X className="h-5 w-5" strokeWidth={1.75} />
            </Button>
          </div>
        </div>

        <div ref={bodyRef} className="flex min-h-0 flex-1 flex-col gap-4 overflow-y-auto px-5 py-4">
          {explain.isPending && (
            <div className="space-y-2.5" role="status">
              {['w-11/12', 'w-full', 'w-4/5', 'w-5/6'].map((width) => (
                <div key={width} className={cn('h-2.5 animate-pulse rounded bg-muted', width)} />
              ))}
              <p className="pt-1 text-[13px] text-muted-foreground">{t.explain.loading}</p>
            </div>
          )}

          {explain.isError && (
            <div className="space-y-3">
              <ErrorBox message={explanationErrorMessage(explain.error)} />
              <Button variant="outline" onClick={() => runExplain(lastRegenerate.current)} disabled={disabled}>
                {t.tryAgain}
              </Button>
            </div>
          )}

          {result && !explain.isPending && (
            <>
              {result.material !== 'used' && (
                <p className="text-[13px] leading-5 text-warning">{withoutMaterial(result.material)}</p>
              )}
              <p className="whitespace-pre-line text-[15px] leading-[1.6] tracking-[-0.03em]">{result.explanation}</p>
              <div className="flex items-center justify-between gap-2 text-[13px] text-muted-foreground">
                {result.material === 'used' ? (
                  <span>{t.explain.fromMaterial}</span>
                ) : (
                  <span />
                )}
                <button
                  type="button"
                  className={textButtonClass}
                  onClick={() => runExplain(true)}
                  disabled={disabled}
                >
                  {t.explain.again}
                </button>
              </div>
            </>
          )}

          {messages.map((message, index) => (
            <p
              key={index}
              className={cn(
                'whitespace-pre-line text-[15px] leading-[1.6] tracking-[-0.03em]',
                message.role === 'user'
                  ? 'max-w-[88%] self-end rounded-lg bg-secondary px-3 py-2'
                  : 'self-start',
              )}
            >
              {message.content}
            </p>
          ))}

          {ask.isPending && (
            <div className="flex gap-1 self-start rounded-xl bg-muted px-3 py-3" role="status" aria-label={t.explain.answering}>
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
              <Button variant="outline" onClick={() => ask.mutate(messages)} disabled={disabled}>
                {t.tryAgain}
              </Button>
            </div>
          )}
        </div>

        <form onSubmit={send} className="px-5 pb-[max(1rem,env(safe-area-inset-bottom))] pt-2">
          <div className="flex items-center gap-2">
            <Input
              value={draft}
              onChange={(e) => setDraft(e.target.value)}
              placeholder={t.explain.questionPlaceholder}
              aria-label={t.explain.question}
              maxLength={4000}
              disabled={!result || disabled || chatFull}
            />
            <Button type="submit" size="icon" variant="outline" className="shrink-0" disabled={!canAsk || !draft.trim()} aria-label={t.explain.send}>
              <SendHorizontal className="h-4 w-4" />
            </Button>
          </div>
          <p className="mt-1.5 text-[13px] text-muted-foreground">
            {chatFull
              ? t.explain.full : t.explain.clears}
          </p>
        </form>
      </aside>
    </>
  )
}

function ErrorBox({ message }: { message: string }) {
  return (
    <p className="text-destructive" role="alert">
      {message}
    </p>
  )
}
