import { useState, type FormEvent, type ReactNode } from 'react'
import { ApiKeys } from '@/components/auth/ApiKeys'
import { AuthField } from '@/components/auth/AuthField'
import { SetupForm } from '@/components/auth/SetupForm'
import { SignInForm } from '@/components/auth/SignInForm'
import { PageHeader, SectionHeader } from '@/components/PageHeader'
import { QueryState } from '@/components/QueryState'
import { SectionTabs, settingsTabs } from '@/components/SectionTabs'
import { toast } from '@/components/Toaster'
import { Button } from '@/components/ui/button'
import { hasDrafts } from '@/lib/lectureEditor'
import { flushOfflineReviews, getPendingReviewCount, removeStudyLists } from '@/lib/offlineQueue'
import { gate, useSession } from '@/lib/session'
import { ApiError, authApi } from '@/services/api'
import type { SessionInfo } from '@/types'

const failureText = (err: unknown) =>
  err instanceof ApiError ? err.message : 'Scio cannot be reached. Check your connection and try again.'

export default function AccountSettings() {
  const session = useSession()

  let content: ReactNode
  if (!session) {
    content = <QueryState error={new Error('unreachable')} onRetry={() => void gate.check()} />
  } else if (session.state === 'setup') {
    content = (
      <Section title="Create your account" note="Your decks, tests and notes stay as they are.">
        <SetupForm />
      </Section>
    )
  } else if (session.state === 'signed_out') {
    content = (
      <Section title="Sign in" note="Do this once on every device on which you use Scio.">
        <SignInForm />
      </Section>
    )
  } else {
    content = <SignedIn session={session} />
  }

  return (
    <div className="mx-auto max-w-5xl space-y-8">
      <SectionTabs tabs={settingsTabs} label="Settings section" />
      <PageHeader title="Account" />
      {session && !session.required && (
        <p className="max-w-xl text-sm text-muted-foreground">
          {session.state === 'signed_in'
            ? 'Scio still opens without signing in, too. That ends with a later version, once all your devices are signed in.'
            : 'Scio is open to every device that can reach it. An account ends that with a later version; until then, everything also works without signing in.'}
        </p>
      )}
      {content}
    </div>
  )
}

function Section({ title, note, children }: { title: string; note?: string; children: ReactNode }) {
  return (
    <section className="max-w-sm space-y-4">
      <div className="space-y-1">
        <SectionHeader title={title} />
        {note && <p className="text-sm text-muted-foreground">{note}</p>}
      </div>
      {children}
    </section>
  )
}

function SignedIn({ session }: { session: SessionInfo }) {
  const [busy, setBusy] = useState(false)
  // What would stay behind on this device; asked before signing out
  const [leftovers, setLeftovers] = useState<string | null>(null)
  const others = session.other_sessions

  const run = async (action: () => Promise<unknown>, done?: string) => {
    if (busy) return
    setBusy(true)
    try {
      await action()
      if (done) toast.success(done)
    } catch (err) {
      toast.error(failureText(err))
    } finally {
      setBusy(false)
    }
  }

  const signOut = async (confirmed: boolean) => {
    if (!confirmed) {
      await flushOfflineReviews({ force: true })
      const ratings = getPendingReviewCount()
      const waiting = [
        ratings > 0 && `${ratings} rating${ratings === 1 ? '' : 's'}`,
        hasDrafts() && 'changes to lecture notes',
      ].filter(Boolean)
      if (waiting.length > 0) {
        setLeftovers(waiting.join(' and '))
        return
      }
    }
    await authApi.signOut()
    removeStudyLists()
  }

  return (
    <>
      <Section
        title={`Signed in as ${session.username}`}
        note="You stay signed in as long as you open Scio at least every 90 days."
      >
        {leftovers ? (
          <div role="alert" className="space-y-3 rounded-lg border border-warning/40 bg-warning/5 p-4 text-sm">
            <p>
              Not yet on the server: {leftovers}. They stay on this device and are sent when you use Scio
              here again.
            </p>
            <div className="flex flex-wrap gap-2">
              <Button variant="outline" disabled={busy} onClick={() => run(() => signOut(true))}>
                Sign out anyway
              </Button>
              <Button variant="ghost" onClick={() => setLeftovers(null)}>
                Stay signed in
              </Button>
            </div>
          </div>
        ) : (
          <div className="flex flex-wrap gap-2">
            <Button variant="outline" disabled={busy} onClick={() => run(() => signOut(false))}>
              Sign out
            </Button>
            {others > 0 && (
              <Button
                variant="outline"
                disabled={busy}
                onClick={() => run(authApi.signOutOthers, 'The other devices are signed out.')}
              >
                Sign out {others} other device{others === 1 ? '' : 's'}
              </Button>
            )}
          </div>
        )}
      </Section>
      <ApiKeys />
      <ChangePassword username={session.username ?? ''} />
    </>
  )
}

const EMPTY = { current: '', password: '', repeat: '' }

function ChangePassword({ username }: { username: string }) {
  const [values, setValues] = useState(EMPTY)
  const [error, setError] = useState<{ field: string; message: string } | null>(null)
  const [busy, setBusy] = useState(false)

  const field = (name: keyof typeof EMPTY) => ({
    name,
    type: 'password',
    value: values[name],
    onChange: (event: { target: { value: string } }) =>
      setValues((prev) => ({ ...prev, [name]: event.target.value })),
    error: error?.field === name ? error.message : undefined,
  })

  const submit = async (event: FormEvent) => {
    event.preventDefault()
    if (busy) return
    if (values.password !== values.repeat) {
      setError({ field: 'repeat', message: 'The two passwords are not the same.' })
      return
    }
    setBusy(true)
    setError(null)
    try {
      await authApi.changePassword({ current: values.current, password: values.password })
      setValues(EMPTY)
      toast.success('Password changed. Other devices are signed out.')
    } catch (err) {
      const inNew = err instanceof ApiError && err.code === 'invalid_password'
      setError({ field: inNew ? 'password' : 'current', message: failureText(err) })
    } finally {
      setBusy(false)
    }
  }

  return (
    <Section title="Change password">
      <form onSubmit={submit} className="space-y-4">
        {/* Tells password managers which entry to update */}
        <input className="sr-only" name="username" autoComplete="username" value={username} readOnly tabIndex={-1} aria-hidden />
        <AuthField label="Current password" autoComplete="current-password" {...field('current')} />
        <AuthField
          label="New password"
          hint="At least 10 characters. Other devices are signed out, API keys stay valid."
          autoComplete="new-password"
          {...field('password')}
        />
        <AuthField label="Repeat new password" autoComplete="new-password" {...field('repeat')} />
        <Button type="submit" variant="outline" className="h-11" disabled={busy}>
          Change password
        </Button>
      </form>
    </Section>
  )
}
