import { Loader2 } from 'lucide-react'
import { Bar } from '@/components/Bar'
import { Button } from '@/components/ui/button'
import { describeProgress } from '@/hooks/useGenerationProgress'
import { t } from '@/lib/i18n'
import type { GenerationProgress } from '@/services/api'

type GenerationStatusProps = {
  progress: GenerationProgress | null
  onCancel?: () => void
}

/**
 * P6.2: waiting panel for a running generation. Shows the polled progress
 * line and, once the backend reports counts, a determinate bar.
 */
export function GenerationStatus({ progress, onCancel }: GenerationStatusProps) {
  const percent =
    progress?.status === 'running' && progress.total
      ? Math.min(100, ((progress.done ?? 0) / progress.total) * 100)
      : null

  return (
    <div className="rounded-lg bg-secondary px-4 py-3" role="status" aria-live="polite">
      <div className="flex items-center gap-3">
        <Loader2 className="h-4 w-4 shrink-0 animate-spin text-muted-foreground" />
        <p className="flex-1 text-muted-foreground">
          {describeProgress(progress) ?? t.create.waiting}
        </p>
        {onCancel && (
          <Button variant="outline" size="sm" className="shrink-0" onClick={onCancel}>
            {t.cancel}
          </Button>
        )}
      </div>
      {percent !== null && <Bar percent={percent} label={t.create.progressLabel} className="mt-3 bg-background" />}
    </div>
  )
}
