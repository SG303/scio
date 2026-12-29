import { TriangleAlert } from 'lucide-react'
import { cn } from '@/lib/utils'

const forgottenText = (lapses: number) =>
  `Forgotten ${lapses} time${lapses === 1 ? '' : 's'} after you had learned it`

/** Small badge for a problem card in card lists. Never blocks the card. */
export function NeedsAttentionBadge({ lapses, className }: { lapses: number; className?: string }) {
  return (
    <span
      title={`${forgottenText(lapses)}. Reword it or split it into smaller cards.`}
      className={cn(
        'inline-flex shrink-0 items-center gap-1 rounded-full border border-warning/25 bg-warning/10 px-2 py-0.5 text-xs font-medium text-warning',
        className,
      )}
    >
      <TriangleAlert className="h-3 w-3" aria-hidden />
      {/* Phones: only the icon, the question needs the room */}
      <span className="sr-only sm:not-sr-only">Needs attention</span>
    </span>
  )
}

/** Hint above a problem card in study and practice; editing stays on the card. */
export function NeedsAttentionHint({ lapses }: { lapses: number }) {
  return (
    <p className="mx-auto mb-3 flex w-fit max-w-full items-center gap-1.5 rounded-full border border-warning/25 bg-warning/10 px-2.5 py-1 text-xs text-warning">
      <TriangleAlert className="h-3.5 w-3.5 shrink-0" aria-hidden />
      <span>
        <span className="font-medium">Needs attention</span> · {forgottenText(lapses).toLowerCase()}.
        <span className="hidden sm:inline"> Consider rewording it.</span>
      </span>
    </p>
  )
}
