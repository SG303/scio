import { useState } from 'react'
import { useQueryClient } from '@tanstack/react-query'
import { CloudOff, Loader2 } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { usePendingReviews } from '@/hooks/usePendingReviews'
import { queryKeys } from '@/lib/constants'
import { useGate } from '@/lib/session'
import { cn } from '@/lib/utils'
import { discardStuckReviews, flushOfflineReviews } from '@/lib/offlineQueue'

const ratings = (n: number) => `${n} rating${n !== 1 ? 's' : ''}`

/**
 * Ratings saved on this device that have not reached the server yet. They
 * sync automatically; after repeated server errors they wait for "Try again"
 * or, after a confirmation, "Discard".
 */
export function PendingReviewsNotice({ className }: { className?: string }) {
  const { pending, stuck } = usePendingReviews()
  const queryClient = useQueryClient()
  const [syncing, setSyncing] = useState(false)
  const [confirmDiscard, setConfirmDiscard] = useState(false)

  // While signed out, SignedOutBar says how many wait and what to do
  const { expired } = useGate()
  if (pending === 0 || expired) return null

  const sync = async () => {
    setSyncing(true)
    const synced = await flushOfflineReviews({ force: true })
    setSyncing(false)
    if (synced > 0) {
      queryClient.invalidateQueries({ queryKey: queryKeys.flashcardDecks })
      queryClient.invalidateQueries({ queryKey: queryKeys.flashcardStats })
      queryClient.invalidateQueries({ queryKey: queryKeys.streak })
    }
  }

  return (
    <div
      role={stuck > 0 ? 'alert' : 'status'}
      className={cn(
        'flex flex-col gap-2 rounded-lg border px-4 py-3 text-sm sm:flex-row sm:items-center sm:justify-between',
        stuck > 0
          ? 'border-destructive/50 bg-destructive/5 text-destructive'
          : 'border-warning/40 bg-warning/5 text-foreground',
        className,
      )}
    >
      <span className="flex items-center gap-2">
        <CloudOff className="h-4 w-4 shrink-0" aria-hidden />
        {stuck > 0
          ? confirmDiscard
            ? `Discard ${ratings(stuck)} that could not be saved? These cards keep their old schedule.`
            : `${ratings(stuck)} could not be saved to the server after several tries.`
          : `${ratings(pending)} saved on this device, waiting to sync.`}
      </span>
      <div className="flex shrink-0 gap-2">
        {confirmDiscard ? (
          <>
            <Button
              size="sm"
              variant="destructive"
              disabled={syncing}
              onClick={() => {
                discardStuckReviews()
                setConfirmDiscard(false)
              }}
            >
              Discard
            </Button>
            <Button size="sm" variant="outline" onClick={() => setConfirmDiscard(false)}>
              Keep
            </Button>
          </>
        ) : (
          <>
            <Button size="sm" variant="outline" onClick={sync} disabled={syncing}>
              {syncing && <Loader2 className="mr-1.5 h-3.5 w-3.5 animate-spin" />}
              {stuck > 0 ? 'Try again' : 'Sync now'}
            </Button>
            {stuck > 0 && (
              <Button size="sm" variant="ghost" disabled={syncing} onClick={() => setConfirmDiscard(true)}>
                Discard…
              </Button>
            )}
          </>
        )}
      </div>
    </div>
  )
}
