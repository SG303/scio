import { useState, type FormEvent } from 'react'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { Plus } from 'lucide-react'
import { AuthField } from '@/components/auth/AuthField'
import { List, ListRow, textButtonClass } from '@/components/List'
import { QueryState } from '@/components/QueryState'
import { toast } from '@/components/Toaster'
import { Button } from '@/components/ui/button'
import { copyText } from '@/lib/clipboard'
import { queryKeys } from '@/lib/constants'
import { t } from '@/lib/i18n'
import { formatDay, formatTime } from '@/lib/utils'
import { ApiError, apiKeysApi } from '@/services/api'
import type { ApiKey } from '@/types'

const MINUTE = 60_000

function lastUsed({ last_used_at }: ApiKey): string {
  if (!last_used_at) return t.keys.neverUsed
  const minutes = Math.floor((Date.now() - new Date(last_used_at).getTime()) / MINUTE)
  if (minutes < 2) return t.keys.usedNow
  if (minutes < 60) return t.keys.usedMinutes(minutes)
  return t.keys.usedAt(`${formatDay(last_used_at)}, ${formatTime(last_used_at)}`)
}

const failure = (err: unknown) =>
  toast.error(err instanceof ApiError ? err.message : t.unreachable)

/** Keys for other programs, one per program. */
export function ApiKeys() {
  const queryClient = useQueryClient()
  const [adding, setAdding] = useState(false)
  // The new key, only until "Done": it cannot be read again
  const [created, setCreated] = useState<{ name: string; key: string } | null>(null)
  const [revoking, setRevoking] = useState<number | null>(null)

  const { data: keys, isLoading, error, refetch } = useQuery({
    queryKey: queryKeys.apiKeys,
    queryFn: apiKeysApi.list,
    staleTime: 0, // "last used" is the proof that a program uses its key
  })

  const revoke = useMutation({
    mutationFn: (key: ApiKey) => apiKeysApi.revoke(key.id),
    onSuccess: (_, key) => toast.success(t.keys.revoked(key.name)),
    onError: failure,
    onSettled: () => {
      setRevoking(null)
      return queryClient.invalidateQueries({ queryKey: queryKeys.apiKeys })
    },
  })

  return (
    <div className="space-y-4">
      <p className="max-w-[55ch] text-[13px] text-muted-foreground">{t.keys.text}</p>

      {created && <CreatedKey name={created.name} value={created.key} onDone={() => setCreated(null)} />}
      {adding && (
        <NewKey
          onCancel={() => setAdding(false)}
          onCreated={(key) => {
            setAdding(false)
            setCreated(key)
            void queryClient.invalidateQueries({ queryKey: queryKeys.apiKeys })
          }}
        />
      )}

      {isLoading || error ? (
        <QueryState loading={isLoading} error={error} onRetry={refetch} />
      ) : (
        keys &&
        keys.length > 0 && (
          <List>
            {keys.map((key) => (
              <ListRow key={key.id} className="flex-wrap">
                <div className="min-w-0 flex-1">
                  <h3 className="text-base font-medium tracking-normal [overflow-wrap:anywhere]">{key.name}</h3>
                  <p className="text-[13px] text-muted-foreground">
                    {revoking === key.id ? t.keys.revokeText : lastUsed(key)}
                  </p>
                </div>
                {revoking === key.id ? (
                  <div className="flex gap-2">
                    <Button size="sm" variant="destructive" disabled={revoke.isPending} onClick={() => revoke.mutate(key)}>
                      {t.keys.revoke}
                    </Button>
                    <Button size="sm" variant="ghost" onClick={() => setRevoking(null)}>
                      {t.keys.keep}
                    </Button>
                  </div>
                ) : (
                  <Button
                    size="sm"
                    variant="outline"
                    className="text-destructive hover:text-destructive"
                    aria-label={t.keys.revokeName(key.name)}
                    onClick={() => setRevoking(key.id)}
                  >
                    {t.keys.revoke}
                  </Button>
                )}
              </ListRow>
            ))}
          </List>
        )
      )}

      {!adding && !created && keys && (
        <button type="button" className={textButtonClass} onClick={() => setAdding(true)}>
          <Plus className="h-4 w-4" aria-hidden />
          {t.keys.add}
        </button>
      )}
    </div>
  )
}

function NewKey({ onCreated, onCancel }: { onCreated: (key: { name: string; key: string }) => void; onCancel: () => void }) {
  const [name, setName] = useState('')
  const create = useMutation({ mutationFn: () => apiKeysApi.create(name), onSuccess: onCreated, onError: failure })
  const submit = (event: FormEvent) => {
    event.preventDefault()
    if (!create.isPending) create.mutate()
  }
  return (
    <form onSubmit={submit} className="max-w-sm space-y-4">
      <AuthField
        label={t.keys.forWhat}
        name="key-name"
        placeholder="life-hub"
        autoComplete="off"
        maxLength={60}
        autoFocus
        value={name}
        onChange={(event) => setName(event.target.value)}
      />
      <div className="flex flex-wrap gap-2">
        <Button type="submit" disabled={create.isPending || !name.trim()}>
          {t.keys.create}
        </Button>
        <Button type="button" variant="ghost" onClick={onCancel}>
          {t.cancel}
        </Button>
      </div>
    </form>
  )
}

function CreatedKey({ name, value, onDone }: { name: string; value: string; onDone: () => void }) {
  const [copied, setCopied] = useState<boolean | null>(null)
  return (
    <div className="max-w-md space-y-3">
      <div>
        <h3 className="text-sm font-semibold">{t.keys.newKey(name)}</h3>
        <p className="text-sm text-muted-foreground">{t.keys.copyNow}</p>
      </div>
      <p data-testid="new-key" className="select-all break-all rounded-md bg-muted px-3 py-2 text-sm">
        {value}
      </p>
      {copied === false && (
        <p role="alert" className="text-sm text-destructive">
          {t.keys.copyFailed}
        </p>
      )}
      <div className="flex flex-wrap gap-2">
        <Button onClick={async () => setCopied(await copyText(value))}>{copied ? t.keys.copied : t.keys.copy}</Button>
        <Button variant="ghost" onClick={onDone}>
          {t.done}
        </Button>
      </div>
    </div>
  )
}
