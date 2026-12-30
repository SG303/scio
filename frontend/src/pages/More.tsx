import { useQuery } from '@tanstack/react-query'
import { LanguageSwitch } from '@/components/layout/LanguageSwitch'
import { ThemeSwitch } from '@/components/layout/ThemeSwitch'
import { LinkRow } from '@/components/List'
import { PageHeader } from '@/components/PageHeader'
import { queryKeys } from '@/lib/constants'
import { t } from '@/lib/i18n'
import { averageScore } from '@/lib/tests'
import { documentsApi, testsApi } from '@/services/api'

/** The areas that have no room in the tab bar of the phone. */
export default function More() {
  const { data: documents } = useQuery({ queryKey: queryKeys.documents, queryFn: documentsApi.list })
  const { data: tests } = useQuery({ queryKey: queryKeys.tests, queryFn: testsApi.list })
  const average = averageScore(tests ?? [])

  return (
    <div>
      <PageHeader title={t.nav.more} />
      <div className="mt-5">
        <LinkRow to="/documents" title={t.nav.documents} value={documents?.length} />
        <LinkRow
          to="/stats"
          title={t.nav.statistics}
          value={average === null ? undefined : t.nav.average(average)}
        />
        <LinkRow to="/settings" title={t.nav.settings} value={t.nav.settingsHint} />
      </div>
      <h2 className="mt-7 text-[13px] font-normal tracking-normal text-muted-foreground">{t.look.title}</h2>
      <ThemeSwitch />
      <h2 className="mt-4 text-[13px] font-normal tracking-normal text-muted-foreground">{t.look.language}</h2>
      <LanguageSwitch />
      <p className="mt-8 text-[13px] text-muted-foreground">{t.nav.version(__APP_VERSION__)}</p>
    </div>
  )
}
