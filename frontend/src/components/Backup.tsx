import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { QueryState } from '@/components/QueryState'
import { toast } from '@/components/Toaster'
import { Button } from '@/components/ui/button'
import { queryKeys } from '@/lib/constants'
import { t } from '@/lib/i18n'
import { formatDay, formatTime, formatWhen } from '@/lib/utils'
import { settingsApi } from '@/services/api'
import type { BackupStatus } from '@/types'

export function backupSummary({ backups, last_failure }: BackupStatus) {
  if (last_failure) return <span className="text-destructive">{t.backup.failed}</span>
  return backups.length > 0 ? t.backup.fine(formatWhen(backups[0].created_at)) : t.backup.none
}

/** The daily backup: when it last ran, and one right now. */
export function Backup() {
  const queryClient = useQueryClient()
  const { data, isLoading, error, refetch } = useQuery({
    queryKey: queryKeys.backups,
    queryFn: settingsApi.backups,
    staleTime: 0,
  })
  const backUp = useMutation({
    mutationFn: settingsApi.backUp,
    onSuccess: () => toast.success(t.backup.made),
    onError: (err) => toast.error(err.message),
    onSettled: () => queryClient.invalidateQueries({ queryKey: queryKeys.backups }),
  })

  if (isLoading || error || !data) return <QueryState loading={isLoading} error={error} onRetry={refetch} />

  const latest = data.backups[0]?.created_at
  return (
    <>
      {data.last_failure && (
        <p role="alert" className="max-w-[55ch] text-destructive [overflow-wrap:anywhere]">
          {t.backup.reason(data.last_failure.reason)}
        </p>
      )}
      {data.last_failure && latest && (
        <p>{t.backup.lastGood(`${formatDay(latest)}, ${formatTime(latest)}`)}</p>
      )}
      <p className="max-w-[55ch] text-[13px] text-muted-foreground">{t.backup.text}</p>
      <Button variant="outline" disabled={backUp.isPending} onClick={() => backUp.mutate()}>
        {backUp.isPending ? t.backup.running : t.backup.now}
      </Button>
    </>
  )
}
