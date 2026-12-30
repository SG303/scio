import { useEffect, useRef } from 'react'
import { SignInForm } from '@/components/auth/SignInForm'
import { Button } from '@/components/ui/button'
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { usePendingReviews } from '@/hooks/usePendingReviews'
import { gate, knownUsername, useGate } from '@/lib/session'

/**
 * Signing in again over the open page, so nothing typed or rated is lost.
 * Closing it in any way means "Later".
 */
export function SessionSheet() {
  const { asking, expired } = useGate()
  const { pending } = usePendingReviews()
  const password = useRef<HTMLInputElement>(null)

  // Signed in in another tab meanwhile? Then there is nothing to ask.
  useEffect(() => {
    if (!expired) return
    const look = () => document.visibilityState === 'visible' && gate.lookAgain()
    window.addEventListener('focus', look)
    document.addEventListener('visibilitychange', look)
    return () => {
      window.removeEventListener('focus', look)
      document.removeEventListener('visibilitychange', look)
    }
  }, [expired])

  // Pages listen for keys on the window (1-4 to rate or answer, Esc to leave).
  // What is typed here must not reach them, not even the Esc that closes the
  // sheet: so it is noted first whether the sheet was open.
  useEffect(() => {
    let isForSheet = false
    const note = () => (isForSheet = gate.getState().asking)
    const stop = (event: KeyboardEvent) => isForSheet && event.stopPropagation()
    window.addEventListener('keydown', note, true)
    document.addEventListener('keydown', stop)
    return () => {
      window.removeEventListener('keydown', note, true)
      document.removeEventListener('keydown', stop)
    }
  }, [])

  return (
    <Dialog open={asking} onOpenChange={(open) => !open && gate.later()}>
      <DialogContent
        className="bottom-0 top-auto z-[70] translate-y-0 rounded-t-[20px] bg-popover pb-[calc(1.5rem+env(safe-area-inset-bottom))] sm:bottom-auto sm:top-1/2 sm:max-w-md sm:-translate-y-1/2 sm:rounded-[20px]"
        onOpenAutoFocus={(event) => {
          if (!knownUsername()) return
          event.preventDefault()
          password.current?.focus()
        }}
        onInteractOutside={(event) => event.preventDefault()}
      >
        <DialogHeader className="text-left">
          <DialogTitle>Please sign in again</DialogTitle>
          <DialogDescription>
            Your sign-in has expired.{' '}
            {pending > 0
              ? `${pending} rating${pending === 1 ? ' is' : 's are'} safe on this device and will be sent afterwards.`
              : 'What you were doing stays as it is.'}
          </DialogDescription>
        </DialogHeader>
        <SignInForm username={knownUsername()} passwordRef={password}>
          <Button type="button" variant="ghost" className="h-11 text-muted-foreground" onClick={() => gate.later()}>
            Later
          </Button>
        </SignInForm>
      </DialogContent>
    </Dialog>
  )
}
