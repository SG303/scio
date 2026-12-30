import type { ReactNode } from 'react'
import type { LucideIcon } from 'lucide-react'
import { cn } from '@/lib/utils'

type EmptyStateProps = {
  icon?: LucideIcon
  title: ReactNode
  description?: ReactNode
  action?: ReactNode
  className?: string
}

/** What is missing, how it gets filled, and the button for it. */
export function EmptyState({ icon: Icon, title, description, action, className }: EmptyStateProps) {
  return (
    <div className={cn('flex flex-col items-start py-6', className)}>
      {Icon && <Icon className="mb-4 h-6 w-6 text-muted-foreground" strokeWidth={1.75} aria-hidden />}
      <h2 className="text-lg font-semibold">{title}</h2>
      {description && <p className="mt-1.5 max-w-[55ch] text-muted-foreground">{description}</p>}
      {action && <div className="mt-5 flex flex-wrap items-center gap-x-5 gap-y-2">{action}</div>}
    </div>
  )
}
