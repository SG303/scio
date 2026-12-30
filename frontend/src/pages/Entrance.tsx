import { SetupForm } from '@/components/auth/SetupForm'
import { SignInForm } from '@/components/auth/SignInForm'
import { usePendingReviews } from '@/hooks/usePendingReviews'
import { t } from '@/lib/i18n'

/** Instead of Scio while signing in is required and this browser is not signed in. */
export default function Entrance({ page }: { page: 'setup' | 'sign-in' }) {
  const { pending } = usePendingReviews()
  return (
    <main className="mx-auto min-h-dvh w-full max-w-md px-5 pb-12 pt-6">
      <p className="flex items-center gap-2.5 text-[17px] font-semibold tracking-tight">
        <img src="/scio_logo.svg" alt="" className="h-7 w-auto" />
        Scio
      </p>
      <h1 className="mb-6 mt-16 text-[1.75rem] font-semibold nav:mt-28">
        {page === 'setup' ? t.account.create : t.signIn}
      </h1>
      {pending > 0 && (
        <p className="mb-6 text-sm text-muted-foreground">
          {t.session.waitingBefore(pending)}
        </p>
      )}
      {page === 'setup' ? <SetupForm /> : <SignInForm />}
    </main>
  )
}
