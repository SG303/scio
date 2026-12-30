import { cn } from '@/lib/utils'

type ChoicesProps<T extends string> = {
  /** Names the group for screen readers. */
  label: string
  options: readonly { value: T; label: string }[]
  value: T
  onChange: (value: T) => void
  className?: string
}

/** A few alternatives side by side; the thick bar marks the selected one. */
export function Choices<T extends string>({ label, options, value, onChange, className }: ChoicesProps<T>) {
  return (
    <div role="group" aria-label={label} className={cn('flex flex-wrap gap-x-5', className)}>
      {options.map((option) => (
        <button
          key={option.value}
          type="button"
          aria-pressed={value === option.value}
          onClick={() => onChange(option.value)}
          className={cn(
            'min-h-11 border-b-[3px] transition-colors nav:min-h-9',
            'focus-visible:outline-hidden focus-visible:ring-2 focus-visible:ring-ring',
            value === option.value
              ? 'border-brand font-semibold text-foreground'
              : 'border-transparent text-muted-foreground hover:text-foreground'
          )}
        >
          {option.label}
        </button>
      ))}
    </div>
  )
}
