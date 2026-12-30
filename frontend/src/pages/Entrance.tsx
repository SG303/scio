import { SetupForm } from '@/components/auth/SetupForm'
import { SignInForm } from '@/components/auth/SignInForm'
import { usePendingReviews } from '@/hooks/usePendingReviews'

/** Instead of Scio while signing in is required and this browser is not signed in. */
export default function Entrance({ page }: { page: 'setup' | 'sign-in' }) {
  const { pending } = usePendingReviews()
  return (
    <main className="mx-auto min-h-dvh w-full max-w-sm px-4 pb-12 pt-6">
      <p className="flex items-center gap-2.5 text-[17px] font-semibold tracking-tight">
        <img src="/scio_logo.svg" alt="" className="h-7 w-auto" />
        Scio
      </p>
      <h1 className="mb-6 mt-20 text-2xl font-semibold tracking-tight">
        {page === 'setup' ? 'Create your account' : 'Sign in'}
      </h1>
      {pending > 0 && (
        <p className="mb-6 text-sm text-muted-foreground">
          {pending} rating{pending === 1 ? ' waits' : 's wait'} on this device and will be sent after you
          sign in.
        </p>
      )}
      {page === 'setup' ? <SetupForm /> : <SignInForm />}
    </main>
  )
}
