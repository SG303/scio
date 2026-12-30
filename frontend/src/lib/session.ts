import { useSyncExternalStore } from 'react'
import { SessionGate, type GateState } from '@/lib/sessionGate'
import { adoptLanguage } from '@/lib/i18n'
import type { SessionInfo } from '@/types'

/** What the server last said about this browser; null until it answered. */
let info: SessionInfo | null = null
/** Since this page was opened. An open page stays open when the sign-in expires. */
let wasSignedIn = false
const listeners = new Set<() => void>()

export function rememberSession(next: SessionInfo): void {
  info = next
  adoptLanguage(next.default_language)
  if (next.state === 'signed_in') wasSignedIn = true
  listeners.forEach((listener) => listener())
}

/** After signing out on purpose there is no page to keep open. */
export function forgetSession(next: SessionInfo): void {
  wasSignedIn = false
  rememberSession(next)
}

export const gate = new SessionGate(async () => {
  try {
    // Not through services/api, whose refused requests end up here
    const response = await fetch('/api/auth/session', { cache: 'no-store' })
    if (!response.ok) return false
    const answer = (await response.json()) as SessionInfo
    rememberSession(answer)
    return answer.state === 'signed_in'
  } catch {
    return false
  }
})

/**
 * The page to show instead of Scio, only while signing in is required: the
 * first setup, or signing in on a browser that was not signed in when the page
 * was opened. Later expiries are handled over the open page.
 */
function entrance(): 'setup' | 'sign-in' | null {
  if (!info?.required || info.state === 'signed_in') return null
  if (info.state === 'setup') return 'setup'
  return wasSignedIn ? null : 'sign-in'
}

const subscribe = (listener: () => void) => {
  listeners.add(listener)
  return () => {
    listeners.delete(listener)
  }
}

export const useSession = (): SessionInfo | null => useSyncExternalStore(subscribe, () => info)
export const useEntrance = () => useSyncExternalStore(subscribe, entrance)
export const useGate = (): GateState => useSyncExternalStore(gate.subscribe, gate.getState)

/** The name for the sheet: it stays after the sign-in expired. */
let lastUsername = ''
subscribe(() => {
  if (info?.username) lastUsername = info.username
})
export const knownUsername = () => lastUsername
