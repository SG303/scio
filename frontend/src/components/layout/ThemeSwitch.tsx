import { useTheme, type ThemeChoice } from '@/lib/theme'
import { cn } from '@/lib/utils'

const choices: { value: ThemeChoice; label: string }[] = [
  { value: 'system', label: 'System' },
  { value: 'light', label: 'Light' },
  { value: 'dark', label: 'Dark' },
]

/** Appearance of this device: like the system, always light or always dark. */
export function ThemeSwitch({ className }: { className?: string }) {
  const { choice, setChoice } = useTheme()
  return (
    <div role="group" aria-label="Appearance" className={cn('flex', className)}>
      {choices.map(({ value, label }) => (
        <button
          key={value}
          type="button"
          aria-pressed={choice === value}
          onClick={() => setChoice(value)}
          className={cn(
            'border-b-[3px] transition-colors',
            'focus-visible:outline-hidden focus-visible:ring-2 focus-visible:ring-ring',
            choice === value
              ? 'border-brand font-semibold text-foreground'
              : 'border-transparent text-muted-foreground hover:text-foreground'
          )}
        >
          {label}
        </button>
      ))}
    </div>
  )
}
