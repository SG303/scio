/**
 * What happens when the server no longer finds this browser signed in. It has
 * done nothing with such a request, so the same one can be sent again.
 *
 * - Something the user did (`waitForSignIn`) opens the sign-in sheet and
 *   waits. "Later" ends the waiting: the page shows an error and keeps what
 *   was typed.
 * - What is safe on this device (ratings), or a page that has nothing to show
 *   (`remind`), opens the sheet too, but not again after "Later".
 * - Anything in the background (`noticed`) never opens it; a bar says that
 *   the sign-in has expired.
 *
 * Same idea as sessionGate.ts in life-hub.
 */
export interface GateState {
  /** The sign-in has expired; the bar shows it. */
  expired: boolean
  /** The sheet is open. */
  asking: boolean
  /** Counts sign-ins after an expiry, so pages can pick up what had to stop. */
  resumed: number
}

export class SessionGate {
  private state: GateState = { expired: false, asking: false, resumed: 0 }
  private listeners = new Set<() => void>()
  private waiting: ((again: boolean) => void)[] = []
  private postponed = false
  private checking: Promise<boolean> | null = null
  private readonly isSignedIn: () => Promise<boolean>

  /** `isSignedIn` asks the server; false also when it does not answer. */
  constructor(isSignedIn: () => Promise<boolean>) {
    this.isSignedIn = isSignedIn
  }

  getState = (): GateState => this.state

  subscribe = (listener: () => void): (() => void) => {
    this.listeners.add(listener)
    return () => this.listeners.delete(listener)
  }

  /**
   * After a refusal: true if the browser is signed in after all, because
   * another tab did it. One question at a time, however many requests were
   * refused together.
   */
  check(): Promise<boolean> {
    this.checking ??= this.isSignedIn()
      .then((yes) => {
        if (yes) this.signedIn()
        return yes
      })
      .finally(() => (this.checking = null))
    return this.checking
  }

  noticed(): void {
    this.set({ expired: true })
  }

  remind(): void {
    this.set({ expired: true, asking: this.state.asking || !this.postponed })
  }

  /** Resolves with whether to send the request again. */
  waitForSignIn(): Promise<boolean> {
    this.ask()
    return new Promise((resolve) => this.waiting.push(resolve))
  }

  /** Also from the bar. */
  ask(): void {
    this.set({ expired: true, asking: true })
  }

  later(): void {
    this.postponed = true
    this.set({ asking: false })
    this.release(false)
  }

  /** Signed in, here or in another tab. */
  signedIn(): void {
    const { expired, resumed } = this.state
    this.postponed = false
    this.set({ expired: false, asking: false, resumed: expired ? resumed + 1 : resumed })
    this.release(true)
  }

  /** The page got the focus back: another tab may have signed in. */
  lookAgain(): void {
    if (this.state.expired) void this.check()
  }

  private release(again: boolean): void {
    const waiting = this.waiting
    this.waiting = []
    waiting.forEach((resolve) => resolve(again))
  }

  private set(change: Partial<GateState>): void {
    const next = { ...this.state, ...change }
    if (Object.entries(next).every(([key, value]) => this.state[key as keyof GateState] === value)) return
    this.state = next
    this.listeners.forEach((listener) => listener())
  }
}
