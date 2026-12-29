import { useId, type ComponentProps } from 'react'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'

type AuthFieldProps = ComponentProps<typeof Input> & {
  label: string
  hint?: string
  error?: string
}

/** Label above, hint and error below. The attributes help password managers. */
export function AuthField({ label, hint, error, ...props }: AuthFieldProps) {
  const id = useId()
  return (
    <div className="space-y-1.5">
      <Label htmlFor={id}>{label}</Label>
      <Input
        id={id}
        required
        spellCheck={false}
        aria-invalid={error ? true : undefined}
        aria-describedby={hint || error ? `${id}-text` : undefined}
        // 16px: phones zoom into fields with smaller text
        className="h-11 text-base"
        {...props}
      />
      {(hint || error) && (
        <p id={`${id}-text`} className={error ? 'text-sm text-destructive' : 'text-xs text-muted-foreground'} role={error ? 'alert' : undefined}>
          {error || hint}
        </p>
      )}
    </div>
  )
}
