import type { ReactNode } from 'react'
import { ArrowLeft } from 'lucide-react'
import { Link } from 'react-router-dom'
import { cn } from '@/lib/utils'

type PageHeaderProps = {
  title: ReactNode
  /** One sentence below the title. */
  description?: ReactNode
  /** At the end of the title's line. */
  actions?: ReactNode
  /** The page this one belongs to. */
  back?: { to: string; label: string }
}

/** The top of a page: the way back, title and actions, one sentence. */
export function PageHeader({ title, description, actions, back }: PageHeaderProps) {
  return (
    <div>
      {back && (
        <Link
          to={back.to}
          className="-ml-1 mb-1 inline-flex min-h-11 items-center gap-2 rounded-md px-1 text-muted-foreground transition-colors hover:text-foreground focus-visible:outline-hidden focus-visible:ring-2 focus-visible:ring-ring"
        >
          <ArrowLeft className="h-[18px] w-[18px]" strokeWidth={1.75} aria-hidden />
          {back.label}
        </Link>
      )}
      {/* The title takes at least its longest word (break-word, unlike anywhere, counts
          it); without room for that beside it, the actions move below. */}
      <div className="flex min-h-11 flex-wrap items-center justify-between gap-x-4 gap-y-2">
        <h1 className="min-w-0 flex-[1_1_min-content] text-[1.75rem] font-semibold leading-tight [overflow-wrap:break-word]">
          {title}
        </h1>
        {actions && (
          <div data-testid="page-actions" className="flex shrink-0 items-center gap-2">
            {actions}
          </div>
        )}
      </div>
      {description && <p className="mt-2 max-w-[65ch] text-muted-foreground">{description}</p>}
    </div>
  )
}

type SectionHeaderProps = {
  title: ReactNode
  /** Quiet count or note shown next to the title. */
  meta?: ReactNode
  action?: ReactNode
  className?: string
}

export function SectionHeader({ title, meta, action, className }: SectionHeaderProps) {
  return (
    <div className={cn('flex min-h-11 items-center justify-between gap-4', className)}>
      <h2 className="text-lg font-semibold">
        {title}
        {meta !== undefined && <span className="ml-3 text-[13px] font-normal text-muted-foreground">{meta}</span>}
      </h2>
      {action}
    </div>
  )
}
