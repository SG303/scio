import type { ReactNode } from 'react'
import { ChevronDown, ChevronRight, MoreHorizontal } from 'lucide-react'
import { Link } from 'react-router-dom'
import { Button } from '@/components/ui/button'
import { DropdownMenu, DropdownMenuContent, DropdownMenuTrigger } from '@/components/ui/dropdown-menu'
import { cn } from '@/lib/utils'

/**
 * Shared list pattern: rows without frames or lines, held apart by space. The
 * name comes first, details below it or, on a PC, at the end of the row.
 */
export function List({ children, className }: { children: ReactNode; className?: string }) {
  return <div className={className}>{children}</div>
}

const rowHeight = 'min-h-[3.9rem] nav:min-h-[3.35rem]'
const focusRing = 'rounded-md focus-visible:outline-hidden focus-visible:ring-2 focus-visible:ring-ring'

type ListRowProps = {
  children: ReactNode
  /** Row contains a stretched link, see `rowLinkClass`. */
  interactive?: boolean
  className?: string
}

export function ListRow({ children, interactive, className }: ListRowProps) {
  return (
    <div className={cn('relative flex items-center gap-4 py-1.5', rowHeight, interactive && 'group', className)}>
      {children}
    </div>
  )
}

/** Makes a row's title link cover the whole row; actions stay clickable above it. */
export const rowLinkClass =
  'after:absolute after:inset-0 after:rounded-md focus-visible:outline-hidden focus-visible:after:ring-2 focus-visible:after:ring-ring group-hover:underline group-hover:decoration-1 group-hover:underline-offset-4'

/** Name and details of a row. */
export function RowText({ title, details, className }: { title: ReactNode; details?: ReactNode; className?: string }) {
  return (
    <div className={cn('min-w-0 flex-1', className)}>
      <div className="font-medium [overflow-wrap:anywhere]">{title}</div>
      {details && <div className="text-[13px] leading-5 text-muted-foreground">{details}</div>}
    </div>
  )
}

/** The value of a row that leads somewhere: below the name, on a PC beside it. */
function TitleAndValue({ title, value }: { title: ReactNode; value?: ReactNode }) {
  return (
    <span className="grid min-w-0 flex-1 gap-0.5 nav:flex nav:items-baseline nav:justify-between nav:gap-8">
      <span className="font-medium [overflow-wrap:anywhere] group-hover:underline group-hover:decoration-1 group-hover:underline-offset-4">
        {title}
      </span>
      {value && <span className="min-w-0 truncate text-[13px] leading-5 text-muted-foreground">{value}</span>}
    </span>
  )
}

/** A row that leads to a page and already gives its short answer. */
export function LinkRow({ to, title, value }: { to: string; title: ReactNode; value?: ReactNode }) {
  return (
    <Link to={to} className={cn('group flex items-center gap-4', rowHeight, focusRing)}>
      <TitleAndValue title={title} value={value} />
      <ChevronRight className="h-[18px] w-[18px] shrink-0 text-muted-foreground" strokeWidth={1.75} aria-hidden />
    </Link>
  )
}

type OpenRowProps = {
  title: ReactNode
  value?: ReactNode
  /** The address of the open row and of the page around it. */
  to: string
  closeTo: string
  open: boolean
  children: ReactNode
}

/** A row that opens in place; every open row has its own address. */
export function OpenRow({ title, value, to, closeTo, open, children }: OpenRowProps) {
  const Chevron = open ? ChevronDown : ChevronRight
  return (
    <div>
      <Link
        to={open ? closeTo : to}
        replace={open}
        aria-expanded={open}
        className={cn('group flex items-center gap-4', rowHeight, focusRing)}
      >
        <TitleAndValue title={title} value={value} />
        <Chevron className="h-[18px] w-[18px] shrink-0 text-muted-foreground" strokeWidth={1.75} aria-hidden />
      </Link>
      {open && <div className="space-y-5 pb-6 pt-1">{children}</div>}
    </div>
  )
}

/** Quiet action without an outline. */
export const textButtonClass = cn(
  'inline-flex min-h-11 items-center gap-2 [overflow-wrap:normal] text-left text-muted-foreground underline decoration-1 underline-offset-[0.35em] transition-colors hover:text-foreground',
  'disabled:pointer-events-none disabled:opacity-50',
  focusRing
)

type RowActionsProps = {
  label: string
  children: ReactNode
  disabled?: boolean
}

/** Trailing "more" menu holding a row's secondary and destructive actions. */
export function RowActions({ label, children, disabled }: RowActionsProps) {
  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <Button
          variant="ghost"
          size="icon"
          className="relative z-10 -mr-2.5 shrink-0 text-muted-foreground hover:text-foreground"
          aria-label={label}
          disabled={disabled}
        >
          <MoreHorizontal className="h-5 w-5" strokeWidth={1.75} />
        </Button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end" className="min-w-[10rem]">
        {children}
      </DropdownMenuContent>
    </DropdownMenu>
  )
}
