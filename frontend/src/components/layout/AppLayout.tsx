import { type ReactNode } from 'react'
import { Link, useLocation } from 'react-router-dom'
import {
  ChartNoAxesColumn,
  ClipboardList,
  Ellipsis,
  FileText,
  FolderOpen,
  Home,
  Layers,
  Plus,
  Settings2,
} from 'lucide-react'
import { SignedOutBar } from '@/components/auth/SignedOutBar'
import { ThemeSwitch } from '@/components/layout/ThemeSwitch'
import { Button } from '@/components/ui/button'
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu'
import { cn } from '@/lib/utils'

/**
 * `match` lists the path prefixes that belong to an area, so detail pages
 * (taking a test, results, creating) keep it highlighted.
 */
const dashboard = { to: '/', icon: Home, label: 'Dashboard', match: [] as string[] }
const subjects = { to: '/subjects', icon: FolderOpen, label: 'Subjects', match: ['/subjects'] }
const flashcards = { to: '/flashcards', icon: Layers, label: 'Flashcards', match: ['/flashcards'] }
const tests = {
  to: '/tests',
  icon: ClipboardList,
  label: 'Tests',
  match: ['/tests', '/test', '/results', '/create'],
}
const documents = { to: '/documents', icon: FileText, label: 'Documents', match: ['/documents'] }
const statistics = { to: '/stats', icon: ChartNoAxesColumn, label: 'Statistics', match: ['/stats'] }
const settings = { to: '/settings', icon: Settings2, label: 'Settings', match: ['/settings'] }

type NavItem = typeof dashboard

/** What the phone keeps behind "More" and the sidebar shows directly. */
export const moreItems = [documents, statistics, settings]

const sidebarItems = [dashboard, subjects, flashcards, tests, documents, statistics]
const tabBarItems = [
  dashboard,
  // The documents are also a tab of the subjects page
  { ...subjects, match: ['/subjects', '/documents'] },
  flashcards,
  tests,
  { to: '/more', icon: Ellipsis, label: 'More', match: ['/more', '/stats', '/settings'] },
]

function isActive(pathname: string, item: NavItem) {
  return (
    pathname === item.to ||
    item.match.some((prefix) => pathname === prefix || pathname.startsWith(`${prefix}/`))
  )
}

const focusRing = 'focus-visible:outline-hidden focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring'

function Brand() {
  return (
    <Link to="/" className={cn('flex min-w-0 flex-1 items-center gap-2.5 rounded-md', focusRing)}>
      <img src="/scio_logo.svg" alt="" className="h-7 w-auto" />
      <span className="text-[17px] font-semibold tracking-tight">Scio</span>
    </Link>
  )
}

function NewMenu() {
  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <Button
          variant="ghost"
          size="icon"
          className="h-11 w-11 text-muted-foreground hover:text-foreground"
          aria-label="Create new"
          title="Create new"
        >
          <Plus className="h-5 w-5" />
        </Button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end" className="min-w-[12rem]">
        <DropdownMenuItem asChild>
          <Link to="/create">
            <ClipboardList className="h-4 w-4 mr-2" />
            New practice test
          </Link>
        </DropdownMenuItem>
        <DropdownMenuItem asChild>
          <Link to="/flashcards/create">
            <Layers className="h-4 w-4 mr-2" />
            New flashcard deck
          </Link>
        </DropdownMenuItem>
      </DropdownMenuContent>
    </DropdownMenu>
  )
}

function SidebarLink({ item, pathname }: { item: NavItem; pathname: string }) {
  const active = isActive(pathname, item)
  return (
    <Link
      to={item.to}
      aria-current={active ? 'page' : undefined}
      className={cn(
        'flex min-h-10 items-center gap-3 border-l-[3px] px-5 text-sm transition-colors',
        focusRing,
        active
          ? 'border-brand font-semibold text-foreground'
          : 'border-transparent text-muted-foreground hover:text-foreground'
      )}
    >
      <item.icon className="h-[18px] w-[18px] shrink-0" strokeWidth={1.75} />
      {item.label}
    </Link>
  )
}

export function AppLayout({ children }: { children: ReactNode }) {
  const { pathname } = useLocation()

  return (
    <div className="min-h-screen bg-background nav:grid nav:grid-cols-[14.5rem_minmax(0,1fr)]">
      <a
        href="#content"
        className="fixed left-4 top-4 z-50 -translate-y-20 rounded-md bg-primary px-4 py-2 text-sm font-semibold text-primary-foreground focus:translate-y-0"
      >
        Skip to content
      </a>

      {/* PC: everything in the sidebar */}
      <div className="sticky top-0 hidden h-dvh flex-col overflow-y-auto py-4 nav:flex">
        <div className="mb-4 flex items-center pl-[23px] pr-3">
          <Brand />
          <NewMenu />
        </div>
        <nav aria-label="Main" className="flex flex-1 flex-col">
          {sidebarItems.map((item) => (
            <SidebarLink key={item.to} item={item} pathname={pathname} />
          ))}
          <div className="min-h-6 flex-1" />
          <SidebarLink item={settings} pathname={pathname} />
        </nav>
        <div className="space-y-2 px-[23px] pt-2 text-xs text-muted-foreground">
          <ThemeSwitch className="gap-4 [&>button]:py-1" />
          <p>Version {__APP_VERSION__}</p>
        </div>
      </div>

      {/* Phone: logo on top, tab bar at the bottom */}
      <header className="flex items-center px-4 pt-3 nav:hidden">
        <Brand />
        <NewMenu />
      </header>

      <main
        id="content"
        tabIndex={-1}
        className="mx-auto w-full max-w-[72rem] px-4 pb-28 pt-6 outline-hidden sm:px-8 nav:pb-12 nav:pt-10"
      >
        <SignedOutBar className="mb-6 rounded-lg" />
        {children}
      </main>

      <nav
        aria-label="Main"
        className="fixed inset-x-0 bottom-0 z-40 bg-background pb-[env(safe-area-inset-bottom)] nav:hidden"
      >
        <div className="grid grid-cols-5">
          {tabBarItems.map((item) => {
            const active = isActive(pathname, item)
            return (
              <Link
                key={item.to}
                to={item.to}
                aria-current={active ? 'page' : undefined}
                className={cn(
                  'relative flex h-16 flex-col items-center justify-center gap-1.5 text-[11px] tracking-tighter transition-colors',
                  focusRing,
                  active ? 'font-semibold text-foreground' : 'text-muted-foreground'
                )}
              >
                {active && <span aria-hidden className="absolute top-0 h-[3px] w-10 bg-brand" />}
                <item.icon className="h-5 w-5" strokeWidth={1.75} />
                {item.label}
              </Link>
            )
          })}
        </div>
      </nav>
    </div>
  )
}
