import { cn } from '@/lib/utils'

/** Thin progress line; `label` says what it measures. */
export function Bar({ percent, label, className }: { percent: number; label: string; className?: string }) {
  const value = Math.round(Math.min(100, Math.max(0, percent)))
  return (
    <div
      role="progressbar"
      aria-label={label}
      aria-valuemin={0}
      aria-valuemax={100}
      aria-valuenow={value}
      className={cn('h-[3px] bg-secondary', className)}
    >
      <div className="h-full bg-brand transition-[width] duration-300" style={{ width: `${value}%` }} />
    </div>
  )
}
