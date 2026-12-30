import { useState, type FormEvent } from 'react'
import { AuthField } from '@/components/auth/AuthField'
import { Button } from '@/components/ui/button'
import { t } from '@/lib/i18n'
import { ApiError, authApi } from '@/services/api'

const FIELD_OF: Record<string, 'code' | 'username' | 'password'> = {
  invalid_code: 'code',
  invalid_username: 'username',
  invalid_password: 'password',
}

/** Creates the account; needs the one-time code from the server. */
export function SetupForm() {
  const [values, setValues] = useState({ code: '', username: '', password: '', repeat: '' })
  const [error, setError] = useState<{ field: string; message: string } | null>(null)
  const [busy, setBusy] = useState(false)

  const field = (name: keyof typeof values) => ({
    name,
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
      const { code, username, password } = values
      await authApi.setUp({ code, username, password })
    } catch (err) {
      const known = err instanceof ApiError
      setError({
        field: (known && FIELD_OF[err.code ?? '']) || 'form',
        message: known ? err.message : t.unreachable,
      })
    } finally {
      setBusy(false)
    }
  }

  return (
    <form onSubmit={submit} className="space-y-4">
      <AuthField
        label={t.account.code}
        hint={t.account.codeHint}
        placeholder="ABCD-2345"
        autoComplete="off"
        autoCapitalize="characters"
        {...field('code')}
      />
      <AuthField label={t.account.username} autoComplete="username" autoCapitalize="none" {...field('username')} />
      <AuthField
        label={t.account.password}
        hint={t.account.passwordHint}
        type="password"
        autoComplete="new-password"
        {...field('password')}
      />
      <AuthField label={t.account.repeatPassword} type="password" autoComplete="new-password" {...field('repeat')} />
      {error?.field === 'form' && (
        <p role="alert" className="text-sm text-destructive">
          {error.message}
        </p>
      )}
      <Button type="submit" className="h-11" disabled={busy}>
        {t.account.createButton}
      </Button>
    </form>
  )
}
