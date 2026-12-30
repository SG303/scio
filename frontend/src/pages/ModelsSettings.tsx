import { useState } from 'react'
import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query'
import { Bot, Plus, Trash2, Loader2 } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select'
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle, DialogTrigger } from '@/components/ui/dialog'
import { DropdownMenuItem } from '@/components/ui/dropdown-menu'
import { QueryState } from '@/components/QueryState'
import { PageHeader } from '@/components/PageHeader'
import { EmptyState } from '@/components/EmptyState'
import { List, ListRow, RowActions, RowText } from '@/components/List'
import { ConfirmDialog } from '@/components/ConfirmDialog'
import { modelsApi, settingsApi } from '@/services/api'
import { cn, formatContextLength, formatPricePerMillion, subscriptionPlan } from '@/lib/utils'
import { queryKeys } from '@/lib/constants'
import { t } from '@/lib/i18n'
import { toast } from '@/components/Toaster'
import type { AIModel, AppSettings } from '@/types'

/** Token-based on/off switch (no extra dependency). */
function Switch({
  checked,
  onChange,
  disabled,
  label,
}: {
  checked: boolean
  onChange: () => void
  disabled?: boolean
  label: string
}) {
  return (
    <button
      type="button"
      role="switch"
      aria-checked={checked}
      aria-label={label}
      onClick={onChange}
      disabled={disabled}
      className={cn(
        'relative inline-flex h-5 w-9 shrink-0 items-center rounded-full border-2 border-transparent transition-colors',
        'focus-visible:outline-hidden focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2 focus-visible:ring-offset-background',
        'disabled:cursor-not-allowed disabled:opacity-50',
        checked ? 'bg-brand' : 'bg-input'
      )}
    >
      <span
        className={cn(
          'pointer-events-none block h-4 w-4 rounded-full bg-background shadow-sm ring-0 transition-transform',
          checked ? 'translate-x-4' : 'translate-x-0'
        )}
      />
    </button>
  )
}

export default function ModelsSettings() {
  const queryClient = useQueryClient()
  const [isAddOpen, setIsAddOpen] = useState(false)
  const [deleting, setDeleting] = useState<AIModel | null>(null)
  const [formData, setFormData] = useState({
    name: '',
    openrouter_id: '',
    description: '',
  })

  const { data: models = [], isLoading, error, refetch } = useQuery({
    queryKey: queryKeys.models,
    queryFn: () => modelsApi.list(false),
  })

  const { data: settings } = useQuery({
    queryKey: queryKeys.settings,
    queryFn: settingsApi.get,
  })

  const createMutation = useMutation({
    mutationFn: modelsApi.create,
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: queryKeys.models })
      setIsAddOpen(false)
      setFormData({ name: '', openrouter_id: '', description: '' })
    },
    onError: (err) => {
      toast.error(err instanceof Error ? err.message : t.models.addFailed)
    },
  })

  const updateMutation = useMutation({
    mutationFn: ({ id, data }: { id: number; data: { is_enabled: boolean } }) =>
      modelsApi.update(id, data),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: queryKeys.models })
    },
    onError: (err) => {
      toast.error(err instanceof Error ? err.message : t.models.updateFailed)
    },
  })

  const deleteMutation = useMutation({
    mutationFn: modelsApi.delete,
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: queryKeys.models })
      setDeleting(null)
    },
    onError: (err) => {
      toast.error(err instanceof Error ? err.message : t.models.deleteFailed)
    },
  })

  const settingsMutation = useMutation({
    mutationFn: (data: Partial<AppSettings>) => settingsApi.update(data),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: queryKeys.settings })
      toast.success(t.models.saved)
    },
    onError: () => {
      // Revert the select to the last saved value
      queryClient.invalidateQueries({ queryKey: queryKeys.settings })
      toast.error(t.models.saveFailed)
    },
  })

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault()
    createMutation.mutate(formData)
  }

  const toggleEnabled = (id: number, currentState: boolean) => {
    updateMutation.mutate({ id, data: { is_enabled: !currentState } })
  }

  // P3.3 pattern: a failed query is an error, not an empty model list
  if (isLoading || error) {
    return <QueryState loading={isLoading} error={error} onRetry={refetch} />
  }

  /** Everything about a model in one quiet block. */
  const details = (model: AIModel) => {
    const plan = subscriptionPlan(model.openrouter_id)
    return (
      <>
        {model.description && <span className="block">{model.description}</span>}
        <span className="block [overflow-wrap:anywhere]">
          {model.openrouter_id}
          {model.context_length && <>, {t.models.context(formatContextLength(model.context_length))}</>}
        </span>
        {model.pricing && !plan && (
          <span className="block">
            {t.models.price(
              formatPricePerMillion(model.pricing.prompt),
              formatPricePerMillion(model.pricing.completion)
            )}
          </span>
        )}
        {plan ? (
          <span className="block">{t.models.inPlan(plan)}</span>
        ) : (
          !model.pricing && !model.context_length && <span className="block">{t.models.noPrice}</span>
        )}
      </>
    )
  }

  return (
    <div>
      <PageHeader
        back={{ to: '/settings', label: t.nav.settings }}
        title={t.models.title}
        description={t.models.intro}
        actions={
          <Dialog open={isAddOpen} onOpenChange={setIsAddOpen}>
            <DialogTrigger asChild>
              <Button variant="outline">
                <Plus className="mr-2 h-4 w-4" />
                {t.models.add}
              </Button>
            </DialogTrigger>
            <DialogContent>
              <form onSubmit={handleSubmit}>
                <DialogHeader>
                  <DialogTitle>{t.models.addTitle}</DialogTitle>
                  <DialogDescription>{t.models.addText}</DialogDescription>
                </DialogHeader>
                <div className="space-y-4 py-4">
                  <div className="space-y-2">
                    <Label htmlFor="name">{t.models.name}</Label>
                    <Input
                      id="name"
                      value={formData.name}
                      onChange={(e) => setFormData({ ...formData, name: e.target.value })}
                      placeholder={t.models.namePlaceholder}
                      required
                    />
                  </div>
                  <div className="space-y-2">
                    <Label htmlFor="openrouter_id">{t.models.id}</Label>
                    <Input
                      id="openrouter_id"
                      value={formData.openrouter_id}
                      onChange={(e) => setFormData({ ...formData, openrouter_id: e.target.value })}
                      placeholder={t.models.idPlaceholder}
                      required
                    />
                    <p className="text-[13px] text-muted-foreground [overflow-wrap:anywhere]">
                      {t.models.idHelpBefore}{' '}
                      <a
                        href="https://openrouter.ai/models"
                        target="_blank"
                        rel="noopener noreferrer"
                        className="underline underline-offset-4"
                      >
                        openrouter.ai/models
                      </a>
                      {t.models.idHelpAfter}
                    </p>
                  </div>
                  <div className="space-y-2">
                    <Label htmlFor="description">{t.optional(t.models.description)}</Label>
                    <Input
                      id="description"
                      value={formData.description}
                      onChange={(e) => setFormData({ ...formData, description: e.target.value })}
                      placeholder={t.models.descriptionPlaceholder}
                    />
                  </div>
                </div>
                <DialogFooter>
                  <Button type="button" variant="outline" onClick={() => setIsAddOpen(false)}>
                    {t.cancel}
                  </Button>
                  <Button type="submit" disabled={createMutation.isPending}>
                    {createMutation.isPending && <Loader2 className="mr-2 h-4 w-4 animate-spin" />}
                    {t.models.add}
                  </Button>
                </DialogFooter>
              </form>
            </DialogContent>
          </Dialog>
        }
      />

      {models.length === 0 ? (
        <EmptyState icon={Bot} title={t.models.none} description={t.models.noneText} className="mt-6" />
      ) : (
        <section className="mt-8">
          <p className="mb-2 text-muted-foreground">
            {t.models.enabled(models.filter((m) => m.is_enabled).length, models.length)}
          </p>
          <List>
            {models.map((model) => (
              <ListRow key={model.id} className="items-start py-3">
                <div className="flex h-6 shrink-0 items-center">
                  <Switch
                    checked={model.is_enabled}
                    onChange={() => toggleEnabled(model.id, model.is_enabled)}
                    disabled={updateMutation.isPending}
                    label={model.is_enabled ? t.models.turnOff(model.name) : t.models.turnOn(model.name)}
                  />
                </div>
                <RowText title={model.name} details={details(model)} />
                <RowActions label={t.moreFor(model.name)} disabled={deleteMutation.isPending}>
                  <DropdownMenuItem
                    className="text-destructive focus:text-destructive"
                    onClick={() => setDeleting(model)}
                  >
                    <Trash2 className="mr-2 h-4 w-4" />
                    {t.delete}
                  </DropdownMenuItem>
                </RowActions>
              </ListRow>
            ))}
          </List>
        </section>
      )}

      <div className="mt-10 max-w-md space-y-8">
        <div className="space-y-2">
          <Label htmlFor="default-model">{t.models.defaultModel}</Label>
          <Select
            value={settings?.default_ai_model_id ? String(settings.default_ai_model_id) : 'none'}
            onValueChange={(value) =>
              settingsMutation.mutate({ default_ai_model_id: value === 'none' ? null : Number(value) })
            }
            disabled={settingsMutation.isPending}
          >
            <SelectTrigger id="default-model">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value="none">{t.models.noDefault}</SelectItem>
              {models
                .filter((m) => m.is_enabled || m.id === settings?.default_ai_model_id)
                .map((model) => (
                  <SelectItem key={model.id} value={String(model.id)}>
                    {model.name}
                  </SelectItem>
                ))}
            </SelectContent>
          </Select>
          <p className="text-[13px] text-muted-foreground">{t.models.defaultText}</p>
        </div>
        <div className="space-y-2">
          <Label htmlFor="verification-model">{t.models.verification}</Label>
          <Select
            value={settings?.verification_model ?? ''}
            onValueChange={(value) => settingsMutation.mutate({ verification_model: value })}
            disabled={settingsMutation.isPending}
          >
            <SelectTrigger id="verification-model">
              <SelectValue placeholder={t.models.pick} />
            </SelectTrigger>
            <SelectContent>
              {settings?.verification_model &&
                !models.some((m) => m.openrouter_id === settings.verification_model) && (
                  <SelectItem value={settings.verification_model}>{settings.verification_model}</SelectItem>
                )}
              {models.map((model) => (
                <SelectItem key={model.openrouter_id} value={model.openrouter_id}>
                  {model.name}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
          <p className="text-[13px] text-muted-foreground">{t.models.verificationText}</p>
        </div>
      </div>

      <ConfirmDialog
        open={deleting !== null}
        title={t.models.deleteTitle(deleting?.name ?? '')}
        text={t.models.deleteText}
        action={t.delete}
        pending={deleteMutation.isPending}
        onConfirm={() => deleting && deleteMutation.mutate(deleting.id)}
        onClose={() => setDeleting(null)}
      />
    </div>
  )
}
