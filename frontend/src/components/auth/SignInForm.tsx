import { useState, type FormEvent, type ReactNode, type RefObject } from 'react'
import { AuthField } from '@/components/auth/AuthField'
import { Button } from '@/components/ui/button'
import { t } from '@/lib/i18n'
import { ApiError, authApi } from '@/services/api'

/** User name and password: on the sign-in page, in the settings and in the sheet. */
export function SignInForm({
  username = '',
  passwordRef,
  children,
}: {
  username?: string
  passwordRef?: RefObject<HTMLInputElement | null>
  children?: ReactNode
}) {
  const [name, setName] = useState(username)
  const [password, setPassword] = useState('')
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)

  const submit = async (event: FormEvent) => {
    event.preventDefault()
    if (busy) return
    setBusy(true)
    setError('')
    try {
      await authApi.signIn({ username: name, password })
    } catch (err) {
      if (err instanceof ApiError) {
        setError(err.message)
        // A wrong password is typed again from scratch
        if (err.code === 'invalid_credentials') setPassword('')
      } else {
        setError(t.unreachable)
      }
    } finally {
      setBusy(false)
    }
  }

  return (
    <form onSubmit={submit} className="space-y-4">
      <AuthField
        label={t.account.username}
        name="username"
        autoComplete="username"
        autoCapitalize="none"
        value={name}
        onChange={(event) => setName(event.target.value)}
      />
      <AuthField
        ref={passwordRef}
        label={t.account.password}
        name="password"
        type="password"
        autoComplete="current-password"
        value={password}
        onChange={(event) => setPassword(event.target.value)}
        error={error}
      />
      <div className="flex flex-wrap items-center gap-x-5 gap-y-2 pt-1">
        <Button type="submit" className="h-11" disabled={busy}>
          {t.signIn}
        </Button>
        {children}
      </div>
    </form>
  )
}
