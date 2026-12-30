import { usePendingReviews } from '@/hooks/usePendingReviews'
import { t } from '@/lib/i18n'
import { gate, useGate } from '@/lib/session'
import { cn } from '@/lib/utils'

/** Says that the sign-in has expired while the page goes on. */
export function SignedOutBar({ className }: { className?: string }) {
  const { expired } = useGate()
  const { pending } = usePendingReviews()
  if (!expired) return null
  return (
    <div
      role="status"
      className={cn('flex items-center justify-between gap-4 bg-secondary px-4 text-sm', className)}
    >
      <span>
        {t.session.notSignedIn}
        {pending > 0 && `, ${t.session.waiting(pending)}`}
      </span>
      <button
        type="button"
        onClick={() => gate.ask()}
        className="min-h-11 shrink-0 font-semibold underline underline-offset-4 focus-visible:outline-hidden focus-visible:ring-2 focus-visible:ring-ring"
      >
        {t.signIn}
      </button>
    </div>
  )
}
