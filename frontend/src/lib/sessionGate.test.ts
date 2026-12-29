import { describe, expect, it, vi } from 'vitest'
import { SessionGate } from './sessionGate'

function setup(signedIn = false) {
  const server = { signedIn }
  const check = vi.fn(async () => server.signedIn)
  return { gate: new SessionGate(check), server, check }
}

/** Whether a promise is still waiting. */
const waits = async (promise: Promise<unknown>) => {
  const waiting = Symbol('waiting')
  await new Promise((resolve) => setTimeout(resolve))
  return (await Promise.race([promise, Promise.resolve(waiting)])) === waiting
}

describe('SessionGate', () => {
  it('lets everything the user did go on after signing in', async () => {
    const { gate } = setup()
    const requests = [gate.waitForSignIn(), gate.waitForSignIn()]
    expect(gate.getState()).toEqual({ expired: true, asking: true, resumed: 0 })
    expect(await waits(requests[0])).toBe(true)
    gate.signedIn()
    expect(await Promise.all(requests)).toEqual([true, true])
    expect(gate.getState()).toEqual({ expired: false, asking: false, resumed: 1 })
  })

  it('"Later" gives up what waits; the next action of the user asks again', async () => {
    const { gate } = setup()
    const save = gate.waitForSignIn()
    gate.later()
    expect(await save).toBe(false)
    expect(gate.getState()).toMatchObject({ expired: true, asking: false })
    void gate.waitForSignIn()
    expect(gate.getState().asking).toBe(true)
  })

  it('reminds only until "Later", e.g. not with every rating', () => {
    const { gate } = setup()
    gate.remind()
    expect(gate.getState().asking).toBe(true)
    gate.later()
    gate.remind()
    expect(gate.getState()).toMatchObject({ expired: true, asking: false })
  })

  it('never opens because of something in the background', () => {
    const { gate } = setup()
    gate.noticed()
    gate.noticed()
    expect(gate.getState()).toEqual({ expired: true, asking: false, resumed: 0 })
    // ... and does not close it either
    gate.ask()
    gate.noticed()
    expect(gate.getState().asking).toBe(true)
  })

  it('works the same when the sign-in expires a second time', async () => {
    const { gate } = setup()
    gate.remind()
    gate.later()
    gate.signedIn()

    gate.noticed()
    expect(gate.getState()).toEqual({ expired: true, asking: false, resumed: 1 })
    // "Later" belonged to the first time
    gate.remind()
    expect(gate.getState().asking).toBe(true)
    const save = gate.waitForSignIn()
    gate.signedIn()
    expect(await save).toBe(true)
    expect(gate.getState()).toEqual({ expired: false, asking: false, resumed: 2 })
  })

  it('asks the server once, and goes on when another tab has signed in', async () => {
    const { gate, server, check } = setup()
    expect(await Promise.all([gate.check(), gate.check()])).toEqual([false, false])
    expect(check).toHaveBeenCalledTimes(1)

    const save = gate.waitForSignIn()
    server.signedIn = true
    gate.lookAgain()
    expect(await save).toBe(true)
    expect(gate.getState().asking).toBe(false)
  })

  it('asks the server nothing when the page comes back while signed in', () => {
    const { gate, check } = setup(true)
    gate.lookAgain()
    expect(check).not.toHaveBeenCalled()
  })
})
