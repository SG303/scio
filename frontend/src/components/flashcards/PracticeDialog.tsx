import { useState } from 'react'
import { useQuery } from '@tanstack/react-query'
import { useNavigate } from 'react-router-dom'
import { Loader2 } from 'lucide-react'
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
import { t } from '@/lib/i18n'
import { flashcardsApi } from '@/services/api'
import { queryKeys } from '@/lib/constants'
import { PRACTICE_FILTERS, practiceDecksKey, practiceFilterLabel, practicePath } from '@/lib/practice'
import type { PracticeCounts, PracticeFilter } from '@/types'

const filterText = (filter: PracticeFilter, { days }: PracticeCounts): string =>
  ({ all: t.practice.allText, weak: t.practice.weakText, due_soon: t.practice.dueSoonText(days) })[filter]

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
      <DialogContent className="max-w-md">
        <DialogHeader className="text-left">
          <DialogTitle>{deckIds.length > 1 ? t.practice.titleMany(deckIds.length) : t.practice.title}</DialogTitle>
          <DialogDescription>{t.practice.text}</DialogDescription>
        </DialogHeader>

        {isLoading ? (
          <div className="flex justify-center py-8">
            <Loader2 className="h-5 w-5 animate-spin text-muted-foreground" />
          </div>
        ) : error || !counts ? (
          <div
            role="alert"
            className="flex items-center justify-between gap-3 text-destructive"
          >
            <span>{error instanceof Error ? error.message : t.practice.loadFailed}</span>
            <Button size="sm" variant="outline" onClick={() => refetch()}>
              {t.tryAgain}
            </Button>
          </div>
        ) : (
          <div className="space-y-2" role="radiogroup" aria-label={t.practice.which}>
            {PRACTICE_FILTERS.map((filter) => (
              <OptionCard
                key={filter}
                indicator="radio"
                selected={selected === filter}
                disabled={counts[filter] === 0}
                onClick={() => setChoice(filter)}
              >
                <div className="flex items-baseline justify-between gap-2">
                  <span className="font-medium">{practiceFilterLabel(filter)}</span>
                  <span className="tabular-nums text-muted-foreground">{counts[filter]}</span>
                </div>
                <p className="text-muted-foreground">{filterText(filter, counts)}</p>
              </OptionCard>
            ))}
          </div>
        )}

        <DialogFooter>
          <Button variant="outline" onClick={() => handleOpenChange(false)}>
            {t.cancel}
          </Button>
          <Button
            disabled={!counts || selectedCount === 0}
            onClick={() => navigate(practicePath(deckIds, selected))}
          >
            {counts ? t.practice.start(selectedCount) : t.practice.begin}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}
