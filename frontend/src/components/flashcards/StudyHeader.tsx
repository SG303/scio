import { ArrowLeft } from 'lucide-react'
import { Bar } from '@/components/Bar'
import { Key } from '@/components/flashcards/FlashcardStudy'
import { t } from '@/lib/i18n'

type StudyHeaderProps = {
  title: string
  /** Quiet note before the count, for example "Offline". */
  note?: string
  done: number
  remaining: number
  exitLabel: string
  onExit: () => void
}

/** The top of studying and practising: the way out, the deck and what is left. */
export function StudyHeader({ title, note, done, remaining, exitLabel, onExit }: StudyHeaderProps) {
  return (
    <header>
      <div className="flex items-center gap-2.5 px-3 py-2 nav:px-5">
        <button
          type="button"
          onClick={onExit}
          aria-label={exitLabel}
          className="flex h-11 min-w-11 shrink-0 items-center justify-center rounded-md text-muted-foreground transition-colors hover:text-foreground focus-visible:outline-hidden focus-visible:ring-2 focus-visible:ring-ring"
        >
          <ArrowLeft className="h-5 w-5" strokeWidth={1.75} />
        </button>
        <Key>Esc</Key>
        <h1 className="min-w-0 flex-1 truncate text-base font-medium tracking-normal">{title}</h1>
        {note && <span className="min-w-0 truncate text-[13px] text-warning">{note}</span>}
        <span className="shrink-0 pr-2 text-[13px] text-muted-foreground">{t.study.left(remaining)}</span>
      </div>
      <Bar percent={(done / (done + remaining)) * 100} label={t.study.progress} />
    </header>
  )
}

/** Quiet lines above a question: its deck, and what is special about the card. */
export function CardNotes({ lapses, deck, early }: { lapses: number | null; deck?: string | null; early?: boolean }) {
  if (lapses === null && !deck && !early) return null
  return (
    <div className="mb-4 space-y-1 text-[13px] text-muted-foreground">
      {deck && <p>{deck}</p>}
      {early && <p>{t.study.early}</p>}
      {lapses !== null && (
        <p className="text-warning">
          {t.card.forgotten(lapses)}. {t.card.reword}
        </p>
      )}
    </div>
  )
}
