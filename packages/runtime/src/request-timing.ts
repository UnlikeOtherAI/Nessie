import { AsyncLocalStorage } from 'node:async_hooks'

/** Where one HTTP request spent its admission and UOA time, for its `Server-Timing` header. */
export type RequestTiming = { admissionMs: number; uoaMs: number; uoaCalls: number }

// An async-context carrier, not shared state: each request roots its own timing
// object with `runWithRequestTiming`, and work outside a request records nothing.
const requestTiming = new AsyncLocalStorage<RequestTiming>()

export const createRequestTiming = (): RequestTiming => ({ admissionMs: 0, uoaMs: 0, uoaCalls: 0 })

export const runWithRequestTiming = <T>(timing: RequestTiming, operation: () => T): T =>
  requestTiming.run(timing, operation)

/**
 * Adds the time since `startedAt` (a `performance.now()` reading) to the
 * current request's phase. UOA time is the sum of the calls this request
 * started; a read it joined while another request had it in flight is not
 * counted again, although the request still waited for it.
 */
export const recordRequestTiming = (phase: 'admission' | 'uoa', startedAt: number): void => {
  const timing = requestTiming.getStore()
  if (!timing) return
  const elapsed = performance.now() - startedAt
  if (phase === 'admission') {
    timing.admissionMs += elapsed
    return
  }
  timing.uoaMs += elapsed
  timing.uoaCalls += 1
}

export const formatServerTiming = (timing: RequestTiming): string =>
  `admission;dur=${timing.admissionMs.toFixed(1)}, uoa;dur=${timing.uoaMs.toFixed(1)};desc="${timing.uoaCalls}"`
