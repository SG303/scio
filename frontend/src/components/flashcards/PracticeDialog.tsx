import { useState } from 'react'
import { useQuery } from '@tanstack/react-query'
import { useNavigate } from 'react-router-dom'
import { Info, Loader2, Target } from 'lucide-react'
import { Button } from '@/components/ui/button'
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog'
import { OptionCard } from '@/components/OptionCard'
import { flashcardsApi } from '@/services/api'
import { queryKeys } from '@/lib/constants'
import { PRACTICE_FILTERS, PRACTICE_FILTER_LABELS, practiceDecksKey, practicePath } from '@/lib/practice'
import type { PracticeCounts, PracticeFilter } from '@/types'

const FILTER_DESCRIPTIONS: Record<PracticeFilter, (counts: PracticeCounts) => string> = {
  all: () => 'Every card, new ones included',
  weak: () => 'Still learning, or forgotten at least twice',
  due_soon: (counts) => `Due in the next ${counts.days} days`,
}

interface PracticeDialogProps {
  deckIds: number[]
  open: boolean
  onOpenChange: (open: boolean) => void
}

/** Picks which cards to practice; the round itself never changes the schedule. */
export function PracticeDialog({ deckIds, open, onOpenChange }: PracticeDialogProps) {
  const navigate = useNavigate()
  const [choice, setChoice] = useState<PracticeFilter | null>(null)
  const decksKey = practiceDecksKey(deckIds)

  const { data: counts, isLoading, error, refetch } = useQuery({
    queryKey: queryKeys.practiceCounts(decksKey),
    queryFn: () => flashcardsApi.getPracticeCounts(deckIds),
    enabled: open && deckIds.length > 0,
    staleTime: 0,
  })

  // Default: weak cards if there are any, else everything
  const selected: PracticeFilter = choice ?? (counts && counts.weak > 0 ? 'weak' : 'all')
  const selectedCount = counts?.[selected] ?? 0

  const handleOpenChange = (next: boolean) => {
    if (!next) setChoice(null)
    onOpenChange(next)
  }

  return (
    <Dialog open={open} onOpenChange={handleOpenChange}>
      <DialogContent className="w-[calc(100%-2rem)] max-w-md rounded-xl">
        <DialogHeader className="text-left">
          <DialogTitle>{deckIds.length > 1 ? `Practice ${deckIds.length} decks` : 'Practice'}</DialogTitle>
          <DialogDescription>
            Go through cards in random order, for example right before an exam.
          </DialogDescription>
        </DialogHeader>

        {isLoading ? (
          <div className="flex justify-center py-8">
            <Loader2 className="h-5 w-5 animate-spin text-muted-foreground" />
          </div>
        ) : error || !counts ? (
          <div
            role="alert"
            className="flex items-center justify-between gap-3 rounded-lg border border-destructive/50 bg-destructive/5 px-3 py-2 text-sm text-destructive"
          >
            <span>{error instanceof Error ? error.message : 'Could not load the cards.'}</span>
            <Button size="sm" variant="outline" onClick={() => refetch()}>
              Try again
            </Button>
          </div>
        ) : (
          <div className="space-y-2" role="radiogroup" aria-label="Cards to practice">
            {PRACTICE_FILTERS.map((filter) => (
              <OptionCard
                key={filter}
                indicator="radio"
                selected={selected === filter}
                disabled={counts[filter] === 0}
                onClick={() => setChoice(filter)}
              >
                <div className="flex items-baseline justify-between gap-2">
                  <span className="font-medium">{PRACTICE_FILTER_LABELS[filter]}</span>
                  <span className="tabular-nums text-muted-foreground">{counts[filter]}</span>
                </div>
                <p className="text-muted-foreground">{FILTER_DESCRIPTIONS[filter](counts)}</p>
              </OptionCard>
            ))}
          </div>
        )}

        <p className="flex items-start gap-2 rounded-lg bg-muted px-3 py-2.5 text-sm text-muted-foreground">
          <Info className="mt-0.5 h-4 w-4 shrink-0" aria-hidden />
          Practice does not change when cards are due. Your ratings here are not saved.
        </p>

        <DialogFooter className="gap-2 sm:gap-0">
          <Button variant="outline" onClick={() => handleOpenChange(false)}>
            Cancel
          </Button>
          <Button
            disabled={!counts || selectedCount === 0}
            onClick={() => navigate(practicePath(deckIds, selected))}
          >
            <Target className="h-4 w-4 mr-2" />
            Start practice{counts ? ` (${selectedCount} card${selectedCount === 1 ? '' : 's'})` : ''}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}
