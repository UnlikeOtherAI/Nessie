import { setTimeout as delay } from 'node:timers/promises'

import {
  DRAIN_STARTED_REASON, LOCK_RENEWAL_FAILED_REASON, QueueRetryAfterError, type QueueSubscription,
} from './queue-contract.js'
import { withoutTeamAuthority } from './team-authority-context.js'

type Outcome = 'done' | 'retry' | 'abandoned' | 'authority_revoked'
type SubscriptionOptions<T> = {
  claim(): Promise<T | null>
  run(item: T, signal: AbortSignal): Promise<void>
  renew(item: T): Promise<boolean>
  settle(item: T, outcome: Outcome, delayMs?: number): Promise<boolean>
  ttlSeconds: number
  pollIntervalMs?: number
  signal?: AbortSignal
}

/** One settle gate covers completion, lock loss and drain deadlines for the original receipt. */
export const createQueueSubscription = <T>(options: SubscriptionOptions<T>): QueueSubscription => {
  const loop = new AbortController()
  const pollMs = options.pollIntervalMs ?? 1_000
  if (!Number.isFinite(pollMs) || pollMs < 10) throw new Error('Invalid queue polling interval.')
  let inFlight: { item: T; abort: AbortController; takeSettle(): boolean } | null = null
  const stop = (): void => {
    loop.abort()
    inFlight?.abort.abort(new Error(DRAIN_STARTED_REASON))
  }
  if (options.signal?.aborted) stop()
  else options.signal?.addEventListener('abort', stop, { once: true })
  const done = withoutTeamAuthority(async () => {
    try {
      while (!loop.signal.aborted) {
        let item: T | null
        try { item = await options.claim() }
        catch { console.error('[queue] Current claim admission was refused.'); item = null }
        if (item === null) {
          await delay(pollMs, undefined, { signal: loop.signal }).catch(() => undefined)
          continue
        }
        let settled = false
        const abort = new AbortController()
        const entry = { item, abort, takeSettle: (): boolean => {
          if (settled) return false
          settled = true; return true
        } }
        inFlight = entry
        if (loop.signal.aborted) abort.abort(new Error(DRAIN_STARTED_REASON))
        let renewalBusy = false
        let failures = 0
        let lost = false
        const timer = withoutTeamAuthority(() => setInterval(() => {
          if (renewalBusy || lost || settled) return
          renewalBusy = true
          void options.renew(item!).then((live) => { failures = live ? 0 : failures + 1 })
            .catch(() => { failures += 1 }).finally(() => {
              renewalBusy = false
              if (failures < 2) return
              lost = true; clearInterval(timer)
              abort.abort(new Error(LOCK_RENEWAL_FAILED_REASON))
            })
        }, Math.max(1_000, Math.floor(options.ttlSeconds * 1_000 / 3))))
        timer.unref()
        let outcome: Outcome = 'done'
        let retryAfterMs: number | undefined
        try {
          await options.run(item, abort.signal)
          if (lost) outcome = 'authority_revoked'
        } catch (error) {
          outcome = lost ? 'authority_revoked' : 'retry'
          if (error instanceof QueueRetryAfterError) retryAfterMs = error.delayMs
        } finally { clearInterval(timer) }
        try {
          if (entry.takeSettle()) await options.settle(item, outcome, retryAfterMs)
        } catch { console.error('[queue] The original receipt could not be settled.') }
        finally { inFlight = null }
      }
    } finally { options.signal?.removeEventListener('abort', stop) }
  })
  return Object.freeze({ done, stop, abandon: async () => {
    stop()
    const entry = inFlight
    if (entry?.takeSettle()) await options.settle(entry.item, 'abandoned')
  } })
}
