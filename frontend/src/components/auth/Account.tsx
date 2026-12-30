import { useState, type FormEvent } from 'react'
import { AuthField } from '@/components/auth/AuthField'
import { SetupForm } from '@/components/auth/SetupForm'
import { SignInForm } from '@/components/auth/SignInForm'
import { textButtonClass } from '@/components/List'
import { QueryState } from '@/components/QueryState'
import { toast } from '@/components/Toaster'
import { Button } from '@/components/ui/button'
import { t } from '@/lib/i18n'
import { hasDrafts } from '@/lib/lectureEditor'
import { flushOfflineReviews, getPendingReviewCount, removeStudyLists } from '@/lib/offlineQueue'
import { gate, useSession } from '@/lib/session'
import { ApiError, authApi } from '@/services/api'
import type { SessionInfo } from '@/types'

const failureText = (err: unknown) => (err instanceof ApiError ? err.message : t.unreachable)

function useAction() {
  const [busy, setBusy] = useState(false)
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
  return { busy, run }
}

const noteClass = 'max-w-[55ch] text-[13px] text-muted-foreground'

/** The account in the settings: create it, sign in, or change the password. */
export function Account() {
  const session = useSession()
  if (!session) return <QueryState error={new Error('unreachable')} onRetry={() => void gate.check()} />
  return (
    <>
      {session.state === 'signed_in' ? (
        <SignedIn session={session} />
      ) : (
        <section className="max-w-md space-y-4">
          <h2 className="text-lg font-semibold">{session.state === 'setup' ? t.account.create : t.signIn}</h2>
          <p className={noteClass}>{session.state === 'setup' ? t.account.createNote : t.account.signInNote}</p>
          {session.state === 'setup' ? <SetupForm /> : <SignInForm />}
        </section>
      )}
      {!session.required && (
        <p className={noteClass}>
          {session.state === 'signed_in' ? t.account.openSignedIn : t.account.openForAll}
        </p>
      )}
    </>
  )
}

function SignedIn({ session }: { session: SessionInfo }) {
  const { busy, run } = useAction()
  const others = session.other_sessions
  return (
    <>
      <div className="space-y-1">
        <h2 className="text-lg font-semibold">{t.account.signedInAs(session.username ?? '')}</h2>
        <p className={noteClass}>{t.account.staysSignedIn}</p>
        {others > 0 && (
          <button
            type="button"
            className={textButtonClass}
            disabled={busy}
            onClick={() => run(authApi.signOutOthers, t.account.othersSignedOut)}
          >
            {t.account.signOutOthers(others)}
          </button>
        )}
      </div>
      <ChangePassword username={session.username ?? ''} />
    </>
  )
}

/** Asks first when something of this device has not reached the server yet. */
export function SignOut() {
  const { busy, run } = useAction()
  const [leftovers, setLeftovers] = useState<string | null>(null)

  const signOut = async (confirmed: boolean) => {
    if (!confirmed) {
      await flushOfflineReviews({ force: true })
      const ratings = getPendingReviewCount()
      const waiting = [
        ratings > 0 && t.count.ratings(ratings),
        hasDrafts() && t.account.leftoverNotes,
      ].filter(Boolean)
      if (waiting.length > 0) {
        setLeftovers(waiting.join(` ${t.and} `))
        return
      }
    }
    await authApi.signOut()
    removeStudyLists()
  }

  if (leftovers) {
    return (
      <div role="alert" className="mt-4 space-y-4">
        <p className="max-w-[55ch]">{t.account.leftovers(leftovers)}</p>
        <div className="flex flex-wrap items-center gap-x-5 gap-y-2">
          <Button variant="outline" disabled={busy} onClick={() => run(() => signOut(true))}>
            {t.account.signOutAnyway}
          </Button>
          <button type="button" className={textButtonClass} onClick={() => setLeftovers(null)}>
            {t.account.staySignedIn}
          </button>
        </div>
      </div>
    )
  }
  return (
    <button type="button" className={`${textButtonClass} mt-4`} disabled={busy} onClick={() => run(() => signOut(false))}>
      {t.account.signOut}
    </button>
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
      setError({ field: 'repeat', message: t.account.notTheSame })
      return
    }
    setBusy(true)
    setError(null)
    try {
      await authApi.changePassword({ current: values.current, password: values.password })
      setValues(EMPTY)
      toast.success(t.account.passwordChanged)
    } catch (err) {
      const inNew = err instanceof ApiError && err.code === 'invalid_password'
      setError({ field: inNew ? 'password' : 'current', message: failureText(err) })
    } finally {
      setBusy(false)
    }
  }

  return (
    <form onSubmit={submit} className="max-w-md space-y-4">
        {/* Tells password managers which entry to update */}
        <input className="sr-only" name="username" autoComplete="username" value={username} readOnly tabIndex={-1} aria-hidden />
        <AuthField label={t.account.currentPassword} autoComplete="current-password" {...field('current')} />
        <AuthField
          label={t.account.newPassword}
          hint={t.account.newPasswordHint}
          autoComplete="new-password"
          {...field('password')}
        />
        <AuthField label={t.account.repeatNewPassword} autoComplete="new-password" {...field('repeat')} />
        <Button type="submit" variant="outline" className="h-11" disabled={busy}>
          {t.account.changePassword}
        </Button>
    </form>
  )
}
