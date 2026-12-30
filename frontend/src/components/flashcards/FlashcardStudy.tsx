import { useEffect, useState, type ReactNode } from 'react'
import { CloudOff, Sparkles } from 'lucide-react'
import { textButtonClass } from '@/components/List'
import { Button } from '@/components/ui/button'
import { t } from '@/lib/i18n'
import { formatIntervalShort } from '@/lib/intervals'
import { ratingStyles } from '@/lib/studyColors'
import { studyKeyAction } from '@/lib/studyKeys'
import { cn } from '@/lib/utils'
import type { FlashcardStudy as FlashcardStudyType } from '@/types'

interface FlashcardStudyProps {
  card: FlashcardStudyType
  onRate: (rating: 1 | 2 | 3 | 4) => void
  isSubmitting?: boolean
  /** The next card is on its way: fades this one out. */
  isLeaving?: boolean
  /** Opens the AI explanation panel. */
  onExplain: () => void
  onEdit: () => void
  /** The explanation panel is open for this card. */
  explainOpen?: boolean
  /** Offline: explaining and editing need the server. */
  toolsDisabled?: boolean
  /** Practice: text under each rating instead of the interval preview. */
  ratingHint?: (rating: number) => string
  /** Notes above the question. */
  children?: ReactNode
}

/**
 * One card: the question, below it the answer once it is shown, and at the
 * bottom, within reach of the thumb, the button to show it or the ratings.
 */
export function FlashcardStudy({
  card,
  onRate,
  isSubmitting,
  isLeaving,
  onExplain,
  onEdit,
  explainOpen,
  toolsDisabled,
  ratingHint,
  children,
}: FlashcardStudyProps) {
  const [isShown, setIsShown] = useState(false)

  // Space/Enter shows the answer, 1–4 rates. Listening on window keeps the keys
  // working without a click: every card is mounted anew, so nothing on it has
  // the focus.
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const target = e.target instanceof HTMLElement ? e.target : null
      const action = studyKeyAction(
        {
          key: e.key,
          repeat: e.repeat,
          ctrlKey: e.ctrlKey,
          metaKey: e.metaKey,
          altKey: e.altKey,
          targetTag: target?.tagName ?? '',
          targetEditable: target?.isContentEditable ?? false,
        },
        { isFlipped: isShown, isSubmitting: !!isSubmitting },
      )
      if (!action) return
      e.preventDefault()
      if (action.type === 'flip') setIsShown((shown) => !shown)
      else onRate(action.rating)
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [isShown, isSubmitting, onRate])

  const column = 'mx-auto w-full max-w-[46rem] px-5'
  return (
    <div className="flex min-h-0 min-w-0 flex-1 flex-col">
      {/* Tapping anywhere shows the answer, too; the button below is for everyone */}
      <div
        data-testid="card"
        className={cn('min-h-0 flex-1 overflow-y-auto', !isShown && 'cursor-pointer')}
        onClick={isShown ? undefined : () => setIsShown(true)}
      >
        <div
          className={cn(column, 'py-8 transition-opacity duration-200 nav:pt-20', isLeaving && 'opacity-0')}
        >
          {children}
          <h2 className="whitespace-pre-wrap text-2xl font-semibold leading-[1.35] tracking-[-0.03em] [overflow-wrap:anywhere] nav:text-3xl nav:leading-[1.35]">
            {card.front}
          </h2>
          {isShown && (
            <>
              <p
                data-testid="answer"
                className="mt-7 max-w-[65ch] whitespace-pre-wrap text-[17px] leading-[1.65] tracking-[-0.03em] [overflow-wrap:anywhere]"
              >
                {card.back}
              </p>
              <div className="mt-6 flex flex-wrap items-center gap-x-5 gap-y-1">
                <Button
                  variant="outline"
                  className={cn('gap-2', explainOpen && 'bg-secondary shadow-[inset_0_-3px_0_var(--accent)]')}
                  onClick={onExplain}
                  disabled={toolsDisabled}
                  aria-pressed={!!explainOpen}
                >
                  {toolsDisabled ? <CloudOff className="h-4 w-4" /> : <Sparkles className="h-4 w-4" />}
                  {t.study.explain}
                </Button>
                <button type="button" className={textButtonClass} onClick={onEdit} disabled={toolsDisabled}>
                  {t.study.editCard}
                </button>
              </div>
              {toolsDisabled && (
                <p className="mt-2 max-w-[55ch] text-[13px] text-muted-foreground">{t.study.toolsOffline}</p>
              )}
            </>
          )}
        </div>
      </div>

      <div className={cn(column, 'pb-[calc(1.25rem+env(safe-area-inset-bottom))] pt-3 nav:pb-8')}>
        {isShown ? (
          <div role="group" aria-label={t.study.ratings} className="grid grid-cols-4 gap-2">
            {ratingStyles.map(({ rating, key, fill }) => (
              <button
                key={rating}
                type="button"
                onClick={() => onRate(rating)}
                disabled={isSubmitting}
                className="flex min-h-[3.9rem] flex-col items-center justify-center gap-1 rounded-lg border border-input text-sm font-semibold transition-colors hover:bg-secondary focus-visible:outline-hidden focus-visible:ring-2 focus-visible:ring-ring disabled:opacity-50 nav:text-base"
              >
                <span className="flex items-center gap-1.5 whitespace-nowrap">
                  <span className={cn('h-2 w-2 rounded-[2px]', fill)} aria-hidden />
                  {t.rating[key]}
                  <Key>{rating}</Key>
                </span>
                <span className="text-[13px] font-normal text-muted-foreground">
                  {ratingHint?.(rating) ?? formatIntervalShort(card.interval_previews?.[rating])}
                </span>
              </button>
            ))}
          </div>
        ) : (
          <Button className="h-[3.25rem] w-full text-base font-semibold" onClick={() => setIsShown(true)}>
            {t.study.showAnswer}
          </Button>
        )}
      </div>
    </div>
  )
}

/** The key for an action, shown on a PC. */
export function Key({ children }: { children: ReactNode }) {
  return (
    <kbd
      aria-hidden
      className="hidden rounded border border-input px-1 font-sans text-[11px] font-normal leading-4 text-muted-foreground nav:inline"
    >
      {children}
    </kbd>
  )
}
