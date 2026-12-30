import type { ReactNode } from 'react'
import { Link, useLocation } from 'react-router-dom'
import {
  ChartNoAxesColumn,
  ClipboardList,
  Ellipsis,
  FileText,
  FolderOpen,
  Home,
  Layers,
  Settings2,
  type LucideIcon,
} from 'lucide-react'
import { SignedOutBar } from '@/components/auth/SignedOutBar'
import { Brand } from '@/components/layout/Brand'
import { t } from '@/lib/i18n'
import { cn } from '@/lib/utils'

type NavItem = {
  to: string
  icon: LucideIcon
  label: 'home' | 'subjects' | 'flashcards' | 'tests' | 'documents' | 'statistics' | 'settings' | 'more'
  /** Path prefixes that belong to the area, so detail pages keep it highlighted. */
  match: string[]
}

const home: NavItem = { to: '/', icon: Home, label: 'home', match: [] }
const subjects: NavItem = { to: '/subjects', icon: FolderOpen, label: 'subjects', match: ['/subjects'] }
const flashcards: NavItem = { to: '/flashcards', icon: Layers, label: 'flashcards', match: ['/flashcards'] }
const tests: NavItem = {
  to: '/tests',
  icon: ClipboardList,
  label: 'tests',
  match: ['/tests', '/test', '/results', '/create'],
}
const documents: NavItem = { to: '/documents', icon: FileText, label: 'documents', match: ['/documents'] }
const statistics: NavItem = { to: '/stats', icon: ChartNoAxesColumn, label: 'statistics', match: ['/stats'] }
const settings: NavItem = { to: '/settings', icon: Settings2, label: 'settings', match: ['/settings'] }

const sidebarItems = [home, subjects, flashcards, tests, documents, statistics]
const tabBarItems: NavItem[] = [
  home,
  subjects,
  flashcards,
  tests,
  { to: '/more', icon: Ellipsis, label: 'more', match: ['/more', '/documents', '/stats', '/settings'] },
]

function isActive(pathname: string, item: NavItem) {
  return (
    pathname === item.to ||
    item.match.some((prefix) => pathname === prefix || pathname.startsWith(`${prefix}/`))
  )
}

const focusRing = 'focus-visible:outline-hidden focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring'

function SidebarLink({ item, pathname }: { item: NavItem; pathname: string }) {
  const active = isActive(pathname, item)
  return (
    <Link
      to={item.to}
      aria-current={active ? 'page' : undefined}
      className={cn(
        'flex min-h-[2.6rem] items-center gap-3 border-l-[3px] px-5 text-sm transition-colors',
        focusRing,
        active
          ? 'border-brand font-semibold text-foreground'
          : 'border-transparent text-muted-foreground hover:text-foreground'
      )}
    >
      <item.icon className="h-[18px] w-[18px] shrink-0" strokeWidth={1.75} />
      {t.nav[item.label]}
    </Link>
  )
}

export function AppLayout({ children }: { children: ReactNode }) {
  const { pathname } = useLocation()

  return (
    <div className="min-h-screen bg-background nav:grid nav:grid-cols-[15.5rem_minmax(0,1fr)]">
      <a
        href="#content"
        className="fixed left-4 top-4 z-50 -translate-y-20 rounded-md bg-primary px-4 py-2 text-sm font-semibold text-primary-foreground focus:translate-y-0"
      >
        {t.nav.skip}
      </a>

      {/* PC: everything in the sidebar */}
      <div className="sticky top-0 hidden h-dvh flex-col overflow-y-auto pb-5 pt-6 nav:flex">
        <header className="mb-5 pl-[23px] pr-3">
          <Brand />
        </header>
        <nav aria-label={t.nav.label} className="flex flex-1 flex-col">
          {sidebarItems.map((item) => (
            <SidebarLink key={item.to} item={item} pathname={pathname} />
          ))}
          <div className="min-h-6 flex-1" />
          <SidebarLink item={settings} pathname={pathname} />
        </nav>
        <footer className="px-[23px] pt-2 text-[13px] text-muted-foreground">
          {t.nav.version(__APP_VERSION__)}
        </footer>
      </div>

      <main
        id="content"
        tabIndex={-1}
        className="mx-auto w-full max-w-[50rem] px-5 pb-28 pt-5 outline-hidden nav:px-8 nav:pb-16 nav:pt-7"
      >
        <SignedOutBar className="mb-6 rounded-lg" />
        {children}
      </main>

      {/* Phone: tab bar at the bottom */}
      <nav
        aria-label={t.nav.label}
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
                  'relative flex h-16 flex-col items-center justify-center gap-1.5 whitespace-nowrap text-[11px] tracking-tighter transition-colors',
                  focusRing,
                  active ? 'font-semibold text-foreground' : 'text-muted-foreground'
                )}
              >
                {active && <span aria-hidden className="absolute top-0 h-[3px] w-10 bg-brand" />}
                <item.icon className="h-5 w-5" strokeWidth={1.75} />
                {t.nav[item.label]}
              </Link>
            )
          })}
        </div>
      </nav>
    </div>
  )
}
