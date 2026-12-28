/** A request without an answer is given up after this time. The server may
 * still have done it. */
const REQUEST_LIMIT_MS = 15_000

/** Counts as an unreachable server: fetch rejects with a TypeError then, too. */
const noAnswer = () => new TypeError('The server did not answer in time')

/** Run a request that must not wait forever; it has to pass on the signal. */
export async function withTimeLimit<T>(request: (signal: AbortSignal) => Promise<T>): Promise<T> {
  const limit = new AbortController()
  const timer = setTimeout(() => limit.abort(), REQUEST_LIMIT_MS)
  try {
    return await request(limit.signal)
  } catch (err) {
    throw limit.signal.aborted ? noAnswer() : err
  } finally {
    clearTimeout(timer)
  }
}
