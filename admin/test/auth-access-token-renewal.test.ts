import assert from 'node:assert/strict'
import test from 'node:test'

import {
  ACCESS_TOKEN_RENEWAL_RETRY_BACKOFF_MS,
  getAccessTokenRenewalRetryDelayMs,
  startAccessTokenRenewal,
} from '../src/providers/useAccessTokenRenewal'

const makeJwt = (expSeconds: number): string => {
  const encode = (value: object): string =>
    Buffer.from(JSON.stringify(value)).toString('base64url')
  return `${encode({ alg: 'HS256', typ: 'JWT' })}.${encode({ exp: expSeconds })}.sig`
}

const flushMicrotasks = async (): Promise<void> => {
  await Promise.resolve()
  await Promise.resolve()
  await Promise.resolve()
}

type FakeTimerEntry = {
  id: number
  callback: () => void
  delayMs: number
  cleared: boolean
}

const createFakeTimers = () => {
  let nextId = 1
  const scheduled: FakeTimerEntry[] = []

  const scheduleTimeout = (
    callback: () => void,
    delayMs: number,
  ): ReturnType<typeof setTimeout> => {
    const entry: FakeTimerEntry = { id: nextId++, callback, delayMs, cleared: false }
    scheduled.push(entry)
    return entry.id as unknown as ReturnType<typeof setTimeout>
  }

  const clearScheduledTimeout = (timer: ReturnType<typeof setTimeout>): void => {
    const id = timer as unknown as number
    const entry = scheduled.find((item) => item.id === id)
    if (entry) entry.cleared = true
  }

  const fireNext = (): FakeTimerEntry => {
    const entry = scheduled.find((item) => !item.cleared)
    assert.ok(entry, 'expected a pending timer')
    entry.cleared = true
    entry.callback()
    return entry
  }

  const pending = (): FakeTimerEntry[] => scheduled.filter((item) => !item.cleared)

  return { clearScheduledTimeout, fireNext, pending, scheduleTimeout, scheduled }
}

test('getAccessTokenRenewalRetryDelayMs follows bounded exponential backoff', () => {
  assert.deepEqual(ACCESS_TOKEN_RENEWAL_RETRY_BACKOFF_MS, [2_000, 5_000, 15_000, 30_000])
  assert.equal(getAccessTokenRenewalRetryDelayMs(0), 2_000)
  assert.equal(getAccessTokenRenewalRetryDelayMs(-3), 2_000)
  assert.equal(getAccessTokenRenewalRetryDelayMs(1), 2_000)
  assert.equal(getAccessTokenRenewalRetryDelayMs(2), 5_000)
  assert.equal(getAccessTokenRenewalRetryDelayMs(3), 15_000)
  assert.equal(getAccessTokenRenewalRetryDelayMs(4), 30_000)
  assert.equal(getAccessTokenRenewalRetryDelayMs(5), 30_000)
  assert.equal(getAccessTokenRenewalRetryDelayMs(99), 30_000)
})

test('startAccessTokenRenewal retries transient failures with 2s -> 5s -> 15s -> 30s backoff and resets on success', async () => {
  const timers = createFakeTimers()
  const nowMs = 1_700_000_000_000
  const dueToken = makeJwt(Math.floor(nowMs / 1000) + 60)
  const target = new EventTarget()
  let shouldFail = true
  let attempts = 0

  const stop = startAccessTokenRenewal({
    clearImportedSession: async () => undefined,
    clearScheduledTimeout: timers.clearScheduledTimeout,
    isDocumentVisible: () => true,
    now: () => nowMs,
    refreshAccessToken: async () => {
      attempts += 1
      if (shouldFail) throw new Error('502 Bad Gateway')
      return 'fresh-token'
    },
    returnEvents: [[() => target, 'focus']],
    scheduleTimeout: timers.scheduleTimeout,
    sessionMode: 'renewable',
    token: dueToken,
  })

  // Initial due token schedules immediately (0ms).
  assert.equal(timers.pending().length, 1)
  assert.equal(timers.pending()[0]?.delayMs, 0)

  const observedRetryDelays: number[] = []
  for (let i = 0; i < 5; i += 1) {
    timers.fireNext()
    await flushMicrotasks()
    const next = timers.pending()[0]
    assert.ok(next, `expected retry timer after failure ${i + 1}`)
    observedRetryDelays.push(next.delayMs)
  }

  assert.deepEqual(observedRetryDelays, [2_000, 5_000, 15_000, 30_000, 30_000])
  assert.equal(attempts, 5)

  // Next attempt succeeds -> no failure retry scheduled and backoff resets.
  shouldFail = false
  timers.fireNext()
  await flushMicrotasks()
  assert.equal(attempts, 6)
  assert.equal(timers.pending().length, 0)

  // A subsequent transient failure (e.g. triggered via focus) starts back at 2s.
  shouldFail = true
  target.dispatchEvent(new Event('focus'))
  await flushMicrotasks()
  assert.equal(attempts, 7)
  assert.equal(timers.pending().length, 1)
  assert.equal(timers.pending()[0]?.delayMs, 2_000)

  stop()
  assert.equal(timers.pending().length, 0)
})

test('startAccessTokenRenewal deduplicates concurrent return events while refresh is in flight', async () => {
  const timers = createFakeTimers()
  const nowMs = 1_700_000_000_000
  const dueToken = makeJwt(Math.floor(nowMs / 1000) + 60)
  const target = new EventTarget()
  let attempts = 0
  let rejectInFlight: ((error: Error) => void) | null = null

  const stop = startAccessTokenRenewal({
    clearImportedSession: async () => undefined,
    clearScheduledTimeout: timers.clearScheduledTimeout,
    isDocumentVisible: () => true,
    now: () => nowMs,
    refreshAccessToken: () => new Promise<string | null>((_resolve, reject) => {
      attempts += 1
      rejectInFlight = reject
    }),
    returnEvents: [[() => target, 'focus'], [() => target, 'visibilitychange']],
    scheduleTimeout: timers.scheduleTimeout,
    sessionMode: 'renewable',
    token: dueToken,
  })

  timers.fireNext()
  assert.equal(attempts, 1)

  // Return events while the first refresh is still pending must not start a second attempt.
  target.dispatchEvent(new Event('focus'))
  target.dispatchEvent(new Event('visibilitychange'))
  assert.equal(attempts, 1)

  assert.ok(rejectInFlight)
  ;(rejectInFlight as (error: Error) => void)(new Error('503 Service Unavailable'))
  await flushMicrotasks()

  // Exactly one failure recorded -> first backoff step (2s), not 5s or 15s.
  assert.equal(timers.pending().length, 1)
  assert.equal(timers.pending()[0]?.delayMs, 2_000)

  stop()
})

test('startAccessTokenRenewal cleanup suppresses retry scheduling after unmount', async () => {
  const timers = createFakeTimers()
  const nowMs = 1_700_000_000_000
  const dueToken = makeJwt(Math.floor(nowMs / 1000) + 60)
  let rejectInFlight: ((error: Error) => void) | null = null

  const stop = startAccessTokenRenewal({
    clearImportedSession: async () => undefined,
    clearScheduledTimeout: timers.clearScheduledTimeout,
    isDocumentVisible: () => true,
    now: () => nowMs,
    refreshAccessToken: () => new Promise<string | null>((_resolve, reject) => {
      rejectInFlight = reject
    }),
    returnEvents: [],
    scheduleTimeout: timers.scheduleTimeout,
    sessionMode: 'renewable',
    token: dueToken,
  })

  timers.fireNext()
  stop()

  assert.ok(rejectInFlight)
  ;(rejectInFlight as (error: Error) => void)(new Error('network down'))
  await flushMicrotasks()

  assert.equal(timers.pending().length, 0)
})
