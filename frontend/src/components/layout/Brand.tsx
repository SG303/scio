import { ClipboardList, Layers, Plus } from 'lucide-react'
import { Link } from 'react-router-dom'
import { Button } from '@/components/ui/button'
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu'
import { t } from '@/lib/i18n'

export function Brand() {
  return (
    <Link
      to="/"
      className="flex min-w-0 items-center gap-2.5 rounded-md focus-visible:outline-hidden focus-visible:ring-2 focus-visible:ring-ring"
    >
      <img src="/scio_logo.svg" alt="" className="h-7 w-auto" />
      <span className="text-[17px] font-semibold tracking-tight">Scio</span>
    </Link>
  )
}

/** The plus sign: a new test or deck. */
export function NewMenu() {
  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <Button
          variant="ghost"
          size="icon"
          className="-mr-2.5 h-11 w-11 text-muted-foreground hover:text-foreground"
          aria-label={t.nav.createNew}
          title={t.nav.createNew}
        >
          <Plus className="h-5 w-5" strokeWidth={1.75} />
        </Button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end" className="min-w-[12rem]">
        <DropdownMenuItem asChild>
          <Link to="/create">
            <ClipboardList className="mr-2 h-4 w-4" />
            {t.nav.newTest}
          </Link>
        </DropdownMenuItem>
        <DropdownMenuItem asChild>
          <Link to="/flashcards/create">
            <Layers className="mr-2 h-4 w-4" />
            {t.nav.newDeck}
          </Link>
        </DropdownMenuItem>
      </DropdownMenuContent>
    </DropdownMenu>
  )
}
