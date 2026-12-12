import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import test from 'node:test'
import type { PrismaClient } from '@prisma/client'
import { ProviderHttpError, QueueRetryAfterError } from '@nessie/runtime'
import { handleRunFailurePath } from './run-failure-path.js'
import { isProviderWait, LONG_PROVIDER_WAIT_MS, PROVIDER_WAIT_EVENT, PROVIDER_WAIT_REASON,
  providerWaitDelayMs, waitForProvider } from './provider-wait.js'

const http = (statusCode: number, message: string, providerCode?: string, retryAfterMs?: number) =>
  new ProviderHttpError(message, { statusCode, ...(providerCode ? { providerCode } : {}),
    ...(retryAfterMs === undefined ? {} : { retryAfterMs }) })

test('a model service that says "not now" in so many words is a wait, never a failure', () => {
  for (const error of [
    new Error('anthropic stream error: overloaded_error'),
    http(503, 'Ledger 503: Provider admission interrupted before dispatch'),
    http(529, 'anthropic chat request failed with HTTP 529'),
    http(500, 'deepseek chat request failed with HTTP 500', undefined, 30_000),
    http(429, 'openai chat request failed with HTTP 429: too many requests', undefined, 60_000),
  ]) assert.equal(isProviderWait(error), true, error.message)
})

test('a plain 500 or a 429 without a retry time retries, then fails, instead of waiting for ever', () => {
  for (const error of [
    http(500, 'deepseek chat request failed with HTTP 500: bad request body'),
    http(429, 'openai chat request failed with HTTP 429: too many requests'),
  ]) assert.equal(isProviderWait(error), false, error.message)
})

test('real refusals and errors that merely mention a status still fail', () => {
  for (const error of [
    http(401, 'openai chat request failed with HTTP 401: invalid api key'),
    http(403, 'kimi-k3 is not allowed for this service'),
    http(400, 'unsupported parameter'),
    http(402, 'insufficient credits'),
    http(503, 'no upstream key', 'ledger_upstream_key_unavailable'),
    new Error('database statement failed with status 500'),
    new Error('Context overflow: unable to compact messages further'),
  ]) assert.equal(isProviderWait(error), false, error.message)
})

test('the wait starts at a minute and doubles to fifteen, with no count that ends it', () => {
  const minutes = [1, 2, 3, 4, 5, 6, 40].map((attempt) =>
    providerWaitDelayMs({ attempt, maxAttempts: 3 }) / 60_000)
  assert.deepEqual(minutes, [1, 2, 4, 8, 15, 15, 15])
  // A service that names a later time is asked then, never sooner.
  assert.equal(providerWaitDelayMs({ attempt: 1, maxAttempts: 3 }, 45 * 60_000), 45 * 60_000)
  assert.equal(providerWaitDelayMs({ attempt: 5, maxAttempts: 3 }, 30_000), 15 * 60_000)
})

test('after two hours of unbroken waiting the person is told once, and the run keeps waiting', async () => {
  const events: Array<Record<string, unknown>> = []
  const prisma = { taskEvent: {
    findFirst: async () => events.length ? { payload: events.at(-1) } : null,
    create: async (args: { data: { payload: Record<string, unknown> } }) => {
      events.push(args.data.payload)
      return {}
    },
  } } as unknown as PrismaClient
  let told = 0
  const overloaded = http(529, 'anthropic chat request failed with HTTP 529')
  const wait = (attempt: number) => waitForProvider(prisma, {
    error: overloaded, queueAttempt: { attempt, maxAttempts: 3 },
    runId: randomUUID(), taskId: randomUUID(), tellLongWait: async () => { told += 1 } })

  assert(await wait(1) instanceof QueueRetryAfterError)
  assert.equal(told, 0, 'a fresh wait tells nobody')
  // The same wait, resumed just now and refused again, two hours after it began.
  events.at(-1)!['waitingSince'] = new Date(Date.now() - LONG_PROVIDER_WAIT_MS - 1000).toISOString()
  events.at(-1)!['resumesAt'] = new Date().toISOString()
  assert(await wait(9) instanceof QueueRetryAfterError, 'no time limit fails the run')
  assert.equal(told, 1)
  assert.equal(events.at(-1)!['told'], true)
  events.at(-1)!['resumesAt'] = new Date().toISOString()
  assert(await wait(10) instanceof QueueRetryAfterError)
  assert.equal(told, 1, 'told once per unbroken wait')
  // Work in between (the last wait resumed long ago) starts a new wait.
  events.at(-1)!['resumesAt'] = new Date(Date.now() - 60 * 60_000).toISOString()
  await wait(1)
  assert.equal(events.at(-1)!['told'], false)
})

const failurePathInput = (caughtError: unknown, attempt: number) => ({
  caughtError, deepWaterHandoffGuard: null, handoffLocator: null, invocations: [], planContext: null,
  queueAttempt: { attempt, maxAttempts: 3 }, streamStarted: true,
  // Reaching any recorder would mean the run had started to fail.
  documentStream: new Proxy({}, { get: () => { throw new Error('a waiting run must not close its stream') } }),
  presence: new Proxy({}, { get: () => { throw new Error('a waiting run must not leave its presence') } }),
  thinkingRecorder: { close: async () => { throw new Error('reached the failure path') } },
})

test('an interactive run past its quick retries waits for the service and resumes from its checkpoint', async () => {
  const events: Array<{ data: { eventType: string; payload: Record<string, unknown> } }> = []
  const prisma = { taskEvent: { create: async (args: (typeof events)[number]) => { events.push(args); return {} } } }
  const context = { run: { id: randomUUID() }, task: { id: randomUUID() } }
  const overloaded = http(503, 'Ledger 503: Provider admission interrupted before dispatch')
  const waited = await handleRunFailurePath({ prisma: prisma as unknown as PrismaClient } as never,
    { interactive: true } as never, context as never, failurePathInput(overloaded, 2) as never)
    .catch((error: unknown) => error)
  assert(waited instanceof QueueRetryAfterError, 'the queue redelivers the run instead of failing it')
  assert.equal(waited.delayMs, 2 * 60_000)
  assert.equal(waited.reason, PROVIDER_WAIT_REASON)
  assert.equal(waited.cause, overloaded)
  assert.equal(events.length, 1)
  assert.equal(events[0]!.data.eventType, PROVIDER_WAIT_EVENT)
  assert.deepEqual([events[0]!.data.payload['reason'], events[0]!.data.payload['delayMs']], ['overloaded', 120_000])

  // A real refusal keeps its failure path.
  await assert.rejects(handleRunFailurePath({ prisma: prisma as unknown as PrismaClient } as never,
    {} as never, context as never, failurePathInput(http(401, 'invalid api key'), 1) as never),
  /reached the failure path/)
  assert.equal(events.length, 1, 'no wait is recorded for a real refusal')
})
