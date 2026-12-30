import type { ReactNode } from 'react'
import { useQuery } from '@tanstack/react-query'
import { Navigate, useParams } from 'react-router-dom'
import { Account, SignOut } from '@/components/auth/Account'
import { ApiKeys } from '@/components/auth/ApiKeys'
import { Backup, backupSummary } from '@/components/Backup'
import { LanguageSwitch } from '@/components/layout/LanguageSwitch'
import { ThemeSwitch, themeLabel } from '@/components/layout/ThemeSwitch'
import { LinkRow, OpenRow } from '@/components/List'
import { PageHeader } from '@/components/PageHeader'
import { queryKeys } from '@/lib/constants'
import { LANGUAGES, t, useLanguage } from '@/lib/i18n'
import { useSession } from '@/lib/session'
import { useTheme } from '@/lib/theme'
import { apiKeysApi, modelsApi, providersApi, settingsApi, testsApi } from '@/services/api'

const SECTIONS = ['appearance', 'language', 'backup', 'account', 'keys'] as const
type Section = (typeof SECTIONS)[number]

/** One row per topic with its short answer. Short topics open in place. */
export default function Settings() {
  const { open } = useParams<{ open: string }>()
  const session = useSession()
  const signedIn = session?.state === 'signed_in'
  const { choice } = useTheme()
  const language = useLanguage()

  // The answers of the rows; one that is missing leaves its row without a value
  const { data: models } = useQuery({ queryKey: queryKeys.models, queryFn: () => modelsApi.list(false) })
  const { data: settings } = useQuery({ queryKey: queryKeys.settings, queryFn: settingsApi.get })
  const { data: openRouter } = useQuery({
    queryKey: queryKeys.openRouterStatus,
    queryFn: providersApi.openRouterStatus,
  })
  const { data: claude } = useQuery({ queryKey: queryKeys.claudeStatus, queryFn: providersApi.claudeStatus })
  const { data: chatgpt } = useQuery({ queryKey: queryKeys.chatgptStatus, queryFn: providersApi.chatgptStatus })
  const { data: templates } = useQuery({ queryKey: queryKeys.templates, queryFn: testsApi.listTemplates })
  const { data: backups } = useQuery({ queryKey: queryKeys.backups, queryFn: settingsApi.backups, staleTime: 0 })
  const { data: keys } = useQuery({ queryKey: queryKeys.apiKeys, queryFn: apiKeysApi.list, enabled: signedIn })

  if (open && !SECTIONS.includes(open as Section)) return <Navigate to="/settings" replace />

  const connected = [
    openRouter?.configured && 'OpenRouter',
    claude?.logged_in && 'Claude',
    chatgpt?.logged_in && 'ChatGPT',
  ].filter(Boolean)
  const providers =
    openRouter && claude && chatgpt
      ? connected.length > 0
        ? t.providers.summary(connected.join(', '))
        : t.providers.summaryNone
      : undefined
  const account = signedIn
    ? session.username
    : session && (session.state === 'setup' ? t.account.notSetUp : t.account.notSignedIn)

  const row = (section: Section, title: string, value: ReactNode, children: ReactNode) => (
    <OpenRow title={title} value={value} to={`/settings/${section}`} closeTo="/settings" open={open === section}>
      {children}
    </OpenRow>
  )

  return (
    <div>
      <PageHeader title={t.nav.settings} />
      <div className="mt-5">
        {row('appearance', t.look.title, themeLabel(choice), <ThemeSwitch />)}
        {row(
          'language',
          t.look.language,
          LANGUAGES.find(({ value }) => value === language)?.label,
          <>
            <LanguageSwitch />
            <p className="max-w-[55ch] text-[13px] text-muted-foreground">{t.look.languageNote}</p>
          </>
        )}
        <LinkRow
          to="/settings/models"
          title={t.models.title}
          value={
            models &&
            t.models.summary(
              models.filter((model) => model.is_enabled).length,
              models.find((model) => model.id === settings?.default_ai_model_id)?.name
            )
          }
        />
        <LinkRow to="/settings/providers" title={t.providers.title} value={providers} />
        <LinkRow
          to="/settings/templates"
          title={t.templates.title}
          value={templates && (templates.length || t.templates.none)}
        />
        {row('backup', t.backup.title, backups && backupSummary(backups), <Backup />)}
        {row('account', t.account.title, account, <Account />)}
        {signedIn && row('keys', t.keys.title, keys && (keys.length || t.templates.none), <ApiKeys />)}
      </div>
      {signedIn && <SignOut />}
    </div>
  )
}
