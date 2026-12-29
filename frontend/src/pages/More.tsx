import { Link } from 'react-router-dom'
import { ChevronRight } from 'lucide-react'
import { moreItems } from '@/components/layout/AppLayout'
import { ThemeSwitch } from '@/components/layout/ThemeSwitch'
import { PageHeader } from '@/components/PageHeader'

/** The areas that have no room in the tab bar of the phone. */
export default function More() {
  return (
    <div className="mx-auto max-w-5xl space-y-8">
      <PageHeader title="More" />
      <ul>
        {moreItems.map((item) => (
          <li key={item.to}>
            <Link
              to={item.to}
              className="flex min-h-14 items-center gap-4 rounded-md font-medium focus-visible:outline-hidden focus-visible:ring-2 focus-visible:ring-ring"
            >
              <item.icon className="h-5 w-5 text-muted-foreground" strokeWidth={1.75} />
              <span className="flex-1">{item.label}</span>
              <ChevronRight className="h-4 w-4 text-muted-foreground" />
            </Link>
          </li>
        ))}
      </ul>
      <section>
        <h2 className="text-sm text-muted-foreground">Appearance</h2>
        <ThemeSwitch className="gap-6 [&>button]:min-h-11" />
      </section>
      <p className="text-sm text-muted-foreground">Version {__APP_VERSION__}</p>
    </div>
  )
}
