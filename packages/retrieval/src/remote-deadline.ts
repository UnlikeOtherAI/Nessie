/**
 * Run one authority's read under the request's deadline. A local authority runs
 * to completion and a failure of its own is thrown: that is a fault, not a
 * fallback. A remote one is cut off at the deadline; its slowness or failure is
 * reported as a state instead of thrown, so one provider that is down can never
 * take a whole request down with it, and never makes local results wait.
 */
export const runUnderDeadline = async <T>(input: {
  authority: 'local' | 'remote'
  signal: AbortSignal
  deadlineMs: number
  run: (signal: AbortSignal) => Promise<T>
  /** Told about a remote failure that is reported as `unavailable`, for the server's log. */
  onError?: (error: unknown) => void
}): Promise<{ state: 'ran'; value: T } | { state: 'timed_out' | 'unavailable' }> => {
  if (input.authority === 'local') return { state: 'ran', value: await input.run(input.signal) }
  const controller = new AbortController()
  const abortOuter = () => controller.abort()
  input.signal.addEventListener('abort', abortOuter, { once: true })
  let timer: ReturnType<typeof setTimeout> | undefined
  const deadline = new Promise<'timed_out'>((resolve) => {
    timer = setTimeout(() => {
      controller.abort()
      resolve('timed_out')
    }, input.deadlineMs)
  })
  try {
    const outcome = await Promise.race([input.run(controller.signal), deadline])
    return outcome === 'timed_out' ? { state: 'timed_out' } : { state: 'ran', value: outcome }
  } catch (error) {
    // The authority's failure is its own, never a hidden row's.
    input.onError?.(error)
    return { state: 'unavailable' }
  } finally {
    if (timer) clearTimeout(timer)
    input.signal.removeEventListener('abort', abortOuter)
  }
}
