import type { ReactNode } from 'react'
import { Check } from 'lucide-react'
import { t } from '@/lib/i18n'
import { cn, formatContextLength, formatPricePerMillion } from '@/lib/utils'
import type { AIModel } from '@/types'

type OptionCardProps = {
  selected: boolean
  onClick: () => void
  /** checkbox for multi-select (documents), radio for single choice (model) */
  indicator: 'checkbox' | 'radio'
  disabled?: boolean
  children: ReactNode
}

/** Selectable row used by the document and model pickers. */
export function OptionCard({ selected, onClick, indicator, disabled, children }: OptionCardProps) {
  return (
    <button
      type="button"
      role={indicator}
      aria-checked={selected}
      onClick={onClick}
      disabled={disabled}
      className={cn(
        'flex w-full items-start gap-3 rounded-lg border border-input p-3 text-left transition-colors disabled:cursor-not-allowed disabled:opacity-50',
        'focus-visible:outline-hidden focus-visible:ring-2 focus-visible:ring-ring',
        selected ? 'border-brand ring-1 ring-brand' : !disabled && 'hover:bg-accent/60'
      )}
    >
      <span
        className={cn(
          'mt-0.5 flex h-4 w-4 shrink-0 items-center justify-center border transition-colors',
          indicator === 'radio' ? 'rounded-full' : 'rounded-[4px]',
          selected ? 'border-brand bg-brand text-brand-foreground' : 'border-input bg-background'
        )}
      >
        {selected &&
          (indicator === 'radio' ? (
            <span className="h-1.5 w-1.5 rounded-full bg-brand-foreground" />
          ) : (
            <Check className="h-3 w-3" strokeWidth={3} />
          ))}
      </span>
      <div className="min-w-0 flex-1">{children}</div>
    </button>
  )
}

/** Name, context window, description and pricing of a model option. */
export function ModelOptionLabel({ model }: { model: AIModel }) {
  return (
    <>
      <div className="flex items-start justify-between gap-2">
        <span className="font-medium">{model.name}</span>
        {model.context_length && (
          <span className="shrink-0 text-[13px] text-muted-foreground">
            {t.models.context(formatContextLength(model.context_length))}
          </span>
        )}
      </div>
      {model.description && (
        <p className="mt-0.5 text-[13px] text-muted-foreground">{model.description}</p>
      )}
      {model.pricing && (
        <p className="mt-0.5 text-[13px] text-muted-foreground">
          {t.create.modelPrice(
            formatPricePerMillion(model.pricing.prompt),
            formatPricePerMillion(model.pricing.completion)
          )}
        </p>
      )}
    </>
  )
}

/** Title and type of a document option. */
export function DocumentOptionLabel({ title, docType }: { title: string; docType: string }) {
  return (
    <>
      <span className="block font-medium">{title}</span>
      <span className="block text-[13px] text-muted-foreground">{docType}</span>
    </>
  )
}
