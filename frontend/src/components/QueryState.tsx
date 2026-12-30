import { useEffect, type ReactNode } from 'react'
import { Loader2, CloudOff, RotateCcw } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { t } from '@/lib/i18n'
import { gate } from '@/lib/session'
import { isSignedOut } from '@/services/api'
import { EmptyState } from '@/components/EmptyState'

type QueryStateProps = {
  loading?: boolean
  error?: unknown
  onRetry?: () => void
  children?: ReactNode
}

/**
 * P3.3: shared loading/error wrapper for query-backed pages. Renders a
 * distinguishable error state with retry instead of letting a failed query
 * fall through to "not found" or an empty-list state.
 */
export function QueryState({
  loading,
  error,
  onRetry,
  children,
}: QueryStateProps) {
  // Only a page that has nothing else to show opens the sheet by itself
  const signedOut = isSignedOut(error)
  useEffect(() => {
    if (signedOut) gate.remind()
  }, [signedOut])

  if (loading) {
    return (
      <div className="flex min-h-[60vh] items-center justify-center" role="status" aria-label={t.page.loading}>
        <Loader2 className="h-6 w-6 animate-spin text-muted-foreground" />
      </div>
    )
  }

  if (signedOut) {
    return (
      <EmptyState
        title={t.page.signedOut}
        description={t.page.signedOutText}
        action={<Button onClick={() => gate.ask()}>{t.signIn}</Button>}
      />
    )
  }

  if (error) {
    return (
      <EmptyState
        icon={CloudOff}
        title={t.page.failed}
        description={t.page.failedText}
        action={
          onRetry && (
            <Button variant="outline" onClick={onRetry}>
              <RotateCcw className="mr-2 h-4 w-4" />
              {t.tryAgain}
            </Button>
          )
        }
      />
    )
  }

  return <>{children ?? null}</>
}
