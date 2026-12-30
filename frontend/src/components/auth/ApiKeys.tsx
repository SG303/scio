import { useState, type FormEvent } from 'react'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { Plus } from 'lucide-react'
import { AuthField } from '@/components/auth/AuthField'
import { List, ListRow } from '@/components/List'
import { SectionHeader } from '@/components/PageHeader'
import { QueryState } from '@/components/QueryState'
import { toast } from '@/components/Toaster'
import { Button } from '@/components/ui/button'
import { copyText } from '@/lib/clipboard'
import { queryKeys } from '@/lib/constants'
import { formatDate } from '@/lib/utils'
import { ApiError, apiKeysApi } from '@/services/api'
import type { ApiKey } from '@/types'

const MINUTE = 60_000

function lastUsed({ last_used_at }: ApiKey): string {
  if (!last_used_at) return 'Never used'
  const minutes = Math.floor((Date.now() - new Date(last_used_at).getTime()) / MINUTE)
  if (minutes < 2) return 'Used just now'
  if (minutes < 60) return `Used ${minutes} minutes ago`
  return `Last used ${formatDate(last_used_at)}`
}

const failure = (err: unknown) =>
  toast.error(err instanceof ApiError ? err.message : 'Scio cannot be reached. Check your connection and try again.')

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
    onSuccess: (_, key) => toast.success(`Key "${key.name}" revoked.`),
    onError: failure,
    onSettled: () => {
      setRevoking(null)
      return queryClient.invalidateQueries({ queryKey: queryKeys.apiKeys })
    },
  })

  return (
    <section className="max-w-xl space-y-4">
      <div className="space-y-1">
        <SectionHeader
          title="API keys"
          meta={keys?.length || undefined}
          action={
            !adding &&
            !created &&
            keys && (
              <Button variant="outline" size="sm" onClick={() => setAdding(true)}>
                <Plus className="mr-1.5 h-4 w-4" />
                New key
              </Button>
            )
          }
        />
        <p className="text-sm text-muted-foreground">
          For other programs, one key each. They can read your subjects, decks, study status and lecture notes,
          and change nothing.
        </p>
      </div>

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
                  <h3 className="truncate text-sm font-medium">{key.name}</h3>
                  <p className="text-xs text-muted-foreground">
                    {revoking === key.id ? 'The program loses access at once. This cannot be undone.' : lastUsed(key)}
                  </p>
                </div>
                {revoking === key.id ? (
                  <div className="flex gap-2">
                    <Button size="sm" variant="destructive" disabled={revoke.isPending} onClick={() => revoke.mutate(key)}>
                      Revoke
                    </Button>
                    <Button size="sm" variant="ghost" onClick={() => setRevoking(null)}>
                      Keep
                    </Button>
                  </div>
                ) : (
                  <Button
                    size="sm"
                    variant="outline"
                    className="text-destructive hover:text-destructive"
                    aria-label={`Revoke ${key.name}`}
                    onClick={() => setRevoking(key.id)}
                  >
                    Revoke
                  </Button>
                )}
              </ListRow>
            ))}
          </List>
        )
      )}
    </section>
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
        label="For which program?"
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
          Create key
        </Button>
        <Button type="button" variant="ghost" onClick={onCancel}>
          Cancel
        </Button>
      </div>
    </form>
  )
}

function CreatedKey({ name, value, onDone }: { name: string; value: string; onDone: () => void }) {
  const [copied, setCopied] = useState<boolean | null>(null)
  return (
    <div className="space-y-3 rounded-lg border p-4">
      <div>
        <h3 className="text-sm font-semibold">Key &quot;{name}&quot;</h3>
        <p className="text-sm text-muted-foreground">Copy it now. It is shown only this once.</p>
      </div>
      <p data-testid="new-key" className="select-all break-all rounded-md bg-muted px-3 py-2 text-sm">
        {value}
      </p>
      {copied === false && (
        <p role="alert" className="text-sm text-destructive">
          Copying does not work here. Select the key and copy it by hand.
        </p>
      )}
      <div className="flex flex-wrap gap-2">
        <Button onClick={async () => setCopied(await copyText(value))}>{copied ? 'Copied' : 'Copy'}</Button>
        <Button variant="ghost" onClick={onDone}>
          Done
        </Button>
      </div>
    </div>
  )
}
