import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import test from 'node:test'
import {
  createLocalInferenceFrameRelay,
  sealLocalInferenceAttempt,
  type PgListener,
  type PgListenerSubscribeOptions,
  WORK_IDLE_LIMIT_MS,
} from '@nessie/runtime'
import type { LocalInferenceResult } from '@nessie/schemas'

import { createConsumedSourceSink } from './disclosure-basis.js'
import { dispatchLocalInference, LocalInferenceDispatchError } from './local-inference-dispatch.js'
import { RunInterruption } from './run-control.js'
import { WorkIdleError } from '../work-idle.js'
import { coverProviderInputComponent, finalizeProvenancedProviderInput } from './provenanced-provider-input.js'
import type { ExecutionDependencies, RunContext } from './types.js'
import type { PrismaClient } from '@prisma/client'
import { localFixtureAdmission } from '../local-human-authority.fixture.js'
import { localInferenceHumanFixture } from './local-inference-human.fixture.js'

// The dispatch's wait, with the database, the listener and the API replicas
// faked: frames stream through the relay and never become rows; the attempt
// row is read only when a read is due; the receipt is the answer.

const keyRing = { activeVersion: 'fixture', keys: { fixture: 'fixture-secret' } }

const fakeListener = () => {
  const subscribers = new Set<{ channel: string; handler: (payload: string) => void } & PgListenerSubscribeOptions>()
  const listener: PgListener = {
    subscribe(channel, handler, options = {}) {
      const entry = { channel, handler, ...options }
      subscribers.add(entry)
      return () => { subscribers.delete(entry) }
    },
    close: async () => undefined,
  }
  return {
    listener,
    announce(payload: object) {
      for (const entry of subscribers) {
        if (entry.channel === 'nessie_local_inference') entry.handler(JSON.stringify(payload))
      }
    },
    reconnect() { for (const entry of subscribers) entry.onReconnect?.() },
  }
}

const frameData = (event: object): string => Buffer.from(JSON.stringify(event)).toString('base64url')

const fixture = () => {
  const ownerUserId = randomUUID()
  const organizationId = randomUUID(), teamId = randomUUID()
  const human = localInferenceHumanFixture(organizationId, teamId, ownerUserId)
  const binding = {
    bindingId: randomUUID(), hostId: randomUUID(), hostEpoch: 1, revision: 1,
    manifestDigest: 'a'.repeat(64), modelName: 'fixture:local', numCtx: 8192,
  }
  type Attempt = {
    id: string; runId: string; state: string; dispatchFence: number; deadlineAt: Date
    leaseExpiresAt: Date | null; encryptedResult: Uint8Array | null; resourceAdmissionId: string | null
    failureReason: string | null
  }
  const state = { attempt: null as Attempt | null, reads: 0, announced: [] as string[] }
  const prisma = {
    $transaction: async (fn: (tx: unknown) => Promise<unknown>): Promise<unknown> => fn(prisma),
    $queryRaw: async () => [],
    $executeRaw: async (_sql: TemplateStringsArray, ...values: unknown[]) => {
      state.announced.push(String(values[1]))
      return 1
    },
    run: { findUnique: async () => ({ status: 'running', cancelRequestedAt: null }) },
    agentLocalInferenceBinding: { findFirst: async () => ({ ...binding, id: binding.bindingId, policyVersion: 0,
      preparedEditorUserId: ownerUserId, preparedEditorTokenVersion: 0, preparedEditorUoaIdentity: null }) },
    localInferenceHost: {
      findFirst: async () => ({
        id: binding.hostId, custodianUserId: ownerUserId, connectionEpoch: 1, inventoryObservedAt: new Date(),
        lastSeenAt: new Date(), pausedAt: null, revokedAt: null,
        inventory: [{ capabilities: ['text'], manifestDigest: binding.manifestDigest, name: binding.modelName,
          numCtxCap: 8192, remoteHost: null, remoteModel: null, reportedAt: new Date().toISOString(), sizeBytes: 100 }],
      }),
      findUnique: async () => ({ inferenceResourceId: null }),
    },
    ...human.delegates,
    scopedSetting: { findMany: async () => [{
      key: 'inference.localAgents.enabled', scope: 'organization', value: true, locked: false,
    }] },
    localInferencePolicyVersion: { findUnique: async () => ({ version: 0 }) },
    channelMember: { findMany: async () => [] }, teamMember: { findMany: async () => [] },
    projectMember: { findMany: async () => [] }, agent: { findMany: async () => [] },
    localInferenceAttempt: {
      findUnique: async () => null,
      findFirst: async (args: { select?: { runId?: boolean } }) => {
        if (args.select?.runId) state.reads += 1
        return state.attempt
      },
      create: async ({ data }: { data: { id: string; runId: string; deadlineAt: Date } }) => {
        state.attempt = { id: data.id, runId: data.runId, state: 'queued', dispatchFence: 1, deadlineAt: data.deadlineAt,
          leaseExpiresAt: null, encryptedResult: null, resourceAdmissionId: null, failureReason: null }
        return { dispatchFence: 1 }
      },
      updateMany: async ({ data }: { data: Partial<Attempt> }) => {
        if (state.attempt) Object.assign(state.attempt, data)
        return { count: 1 }
      },
    },
  }
  const listener = fakeListener()
  const relay = createLocalInferenceFrameRelay()
  const context = {
    agent: { id: randomUUID(), ownerUserId, provider: 'local/ollama', localInferenceBindingId: binding.bindingId },
    channel: { organizationId, owningTeamId: teamId }, run: { id: randomUUID() },
    originalHumanActor: human.actor,
    consumedSources: createConsumedSourceSink(),
  } as unknown as RunContext
  const streamed: string[] = []
  const thought: string[] = []
  const settled = { done: false }
  const start = (options: { idleLimitMs?: number; signal?: AbortSignal } = {}) => {
    const outcome = dispatchLocalInference({
      binding, context, idleLimitMs: options.idleLimitMs ?? WORK_IDLE_LIMIT_MS,
      ...(options.signal ? { signal: options.signal } : {}), deps: {
        atRestEncryptionKeyRing: keyRing, localInferenceFrames: relay, pgListener: listener.listener, prisma,
        humanAuthorityAdmission: localFixtureAdmission(prisma as unknown as PrismaClient),
      } as unknown as ExecutionDependencies,
      onReasoningDelta: async (text) => { thought.push(text) },
      onTextDelta: async (text) => { streamed.push(text) },
      providerInput: finalizeProvenancedProviderInput([
        coverProviderInputComponent({ role: 'user', content: 'Say hello' }, 'direct_prompt'),
      ]),
      runFence: randomUUID(), thinking: true, tools: [],
    })
    void outcome.then(() => { settled.done = true }, () => { settled.done = true })
    return outcome
  }
  const frame = (sequence: number, event: object, dispatchFence = 1, final = false) => {
    assert.ok(state.attempt, 'no attempt was persisted')
    return relay.publish({ attemptId: state.attempt.id, data: frameData(event), dispatchFence, final, sequence })
  }
  const complete = (content: string, reasoning: string | null = null) => {
    assert.ok(state.attempt)
    const result: LocalInferenceResult = {
      capability: {
        discoveredAt: new Date().toISOString(), model: binding.modelName, provider: 'local_device', source: 'live',
        structuredOutputMode: 'text-only', supportsChat: true, supportsEmbeddings: false, supportsModelDiscovery: true,
        supportsStreaming: true, supportsVision: false, systemPromptMode: 'native', toolCallingMode: 'disabled',
        toolResultMode: 'native-tool-message', usageReporting: { inputTokens: true, outputTokens: true,
          cachedInputTokens: false, cachedOutputTokens: false, cacheReadTokens: false, cacheWriteTokens: false,
          providerReportedCost: false },
      },
      content, finishReason: 'stop', modelDigest: binding.manifestDigest, reasoning, remoteHost: null,
      remoteModel: null, toolCalls: [], usage: { inputTokens: 2, outputTokens: 4 },
    }
    Object.assign(state.attempt, { state: 'completed', encryptedResult: sealLocalInferenceAttempt(keyRing, result) })
    listener.announce({ attemptId: state.attempt.id, event: 'result', hostId: binding.hostId, resourceId: null })
  }
  const attempt = (): Attempt => {
    assert.ok(state.attempt, 'no attempt was persisted')
    return state.attempt
  }
  return { attempt, binding, complete, frame, listener, settled, start, state, streamed, thought }
}

const settle = async (turns = 10): Promise<void> => {
  for (let turn = 0; turn < turns; turn += 1) await new Promise((resolve) => setImmediate(resolve))
}

test('frames stream in order without a read, and the receipt adds nothing they already said', async () => {
  const f = fixture()
  const outcome = f.start()
  await settle()
  assert.equal(f.state.reads, 1, 'one read after the insert')
  assert.equal(f.state.announced.length, 1, 'the insert announces the attempt as queued')
  assert.equal(f.frame(1, { type: 'reasoning_text.delta', text: 'Thinking.' }), 1)
  f.frame(2, { type: 'output_text.delta', text: 'Hel' })
  f.frame(3, { type: 'output_text.delta', text: 'lo' })
  await settle()
  assert.deepEqual(f.streamed, ['Hel', 'lo'])
  assert.deepEqual(f.thought, ['Thinking.'])
  assert.equal(f.state.reads, 1, 'a frame made the dispatch read the attempt')
  f.complete('Hello', 'Thinking.')
  const result = await outcome
  assert.equal(result.outputText, 'Hello')
  assert.deepEqual(f.streamed, ['Hel', 'lo'], 'the receipt repeated streamed text')
  assert.deepEqual(f.thought, ['Thinking.'])
  assert.equal(f.state.reads, 2)
})

test('a gap stops the preview and the receipt completes the text once', async () => {
  const f = fixture()
  const outcome = f.start()
  await settle()
  f.frame(1, { type: 'output_text.delta', text: 'One, ' })
  f.frame(3, { type: 'output_text.delta', text: 'three, ' })
  f.frame(4, { type: 'output_text.delta', text: 'four.' })
  await settle()
  assert.deepEqual(f.streamed, ['One, '], 'frames after a lost one were applied out of order')
  f.complete('One, two, three, four.')
  await outcome
  assert.equal(f.streamed.join(''), 'One, two, three, four.')
  assert.deepEqual(f.streamed, ['One, ', 'two, three, four.'])
})

test('a frame of another dispatch fence and a repeated frame are ignored', async () => {
  const f = fixture()
  const outcome = f.start()
  await settle()
  assert.equal(f.frame(1, { type: 'output_text.delta', text: 'stale' }, 2), 0, 'the relay delivered a foreign fence')
  f.frame(1, { type: 'output_text.delta', text: 'Fresh' })
  f.frame(1, { type: 'output_text.delta', text: 'Fresh' })
  await settle()
  assert.deepEqual(f.streamed, ['Fresh'])
  f.complete('Fresh')
  await outcome
  assert.deepEqual(f.streamed, ['Fresh'])
})

test('the host\'s final empty frame ends the preview and the receipt delivers; the run does not fail', async () => {
  const f = fixture()
  const outcome = f.start()
  await settle()
  f.frame(1, { type: 'output_text.delta', text: 'Hel' })
  f.frame(2, { type: 'output_text.delta', text: 'lo' })
  // The host always sends the final frame, with no text left (local-inference-frames.ts).
  f.frame(3, { type: 'output_text.delta', text: '' }, 1, true)
  await settle()
  assert.deepEqual(f.streamed, ['Hel', 'lo'])
  f.complete('Hello')
  assert.equal((await outcome).outputText, 'Hello')
  assert.deepEqual(f.streamed, ['Hel', 'lo'], 'nothing was repeated and nothing failed')
})

test('a receipt with no frames at all still delivers its whole answer', async () => {
  const f = fixture()
  const outcome = f.start()
  await settle()
  f.complete('Whole answer.', 'Whole thought.')
  assert.equal((await outcome).outputText, 'Whole answer.')
  assert.deepEqual(f.streamed, ['Whole answer.'])
  assert.deepEqual(f.thought, ['Whole thought.'])
})

test('nothing reads the attempt on a clock; a reconnect reads it exactly once', async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout', 'setInterval', 'Date'] })
  const f = fixture()
  const outcome = f.start()
  await settle()
  assert.equal(f.state.reads, 1)
  t.mock.timers.tick(10_000)
  await settle()
  assert.equal(f.state.reads, 1, 'ten quiet seconds read the attempt again')
  f.listener.announce({ attemptId: randomUUID(), event: 'result', hostId: f.binding.hostId, resourceId: null })
  await settle()
  assert.equal(f.state.reads, 1, 'another attempt\'s receipt woke this dispatch')
  f.listener.reconnect()
  await settle()
  assert.equal(f.state.reads, 2, 'a reconnect must read once')
  f.listener.announce({ attemptId: f.attempt().id, event: 'leased', hostId: f.binding.hostId, resourceId: null })
  await settle()
  assert.equal(f.state.reads, 3, 'the lease announcement must be read')
  f.complete('Done.')
  await outcome
  assert.equal(f.state.reads, 4)
})

test('a lease that runs out is read at its expiry, and the attempt times out there', async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout', 'setInterval', 'Date'], now: Date.now() })
  const f = fixture()
  const outcome = f.start().catch((error: unknown) => error)
  await settle()
  Object.assign(f.attempt(), { state: 'accepted', leaseExpiresAt: new Date(Date.now() + 60_000) })
  f.listener.announce({ attemptId: f.attempt().id, event: 'leased', hostId: f.binding.hostId, resourceId: null })
  await settle()
  assert.equal(f.state.reads, 2)
  t.mock.timers.tick(59_000)
  await settle()
  assert.equal(f.state.reads, 2, 'read before the lease ran out')
  t.mock.timers.tick(1_000)
  await settle()
  assert.equal(f.state.reads, 3, 'the expired lease was never read')
  assert.match(String((await outcome as Error).message), /timed out/)
  assert.equal(f.settled.done, true)
})

// Pickup is bounded; generation is not. A computer gets five minutes to take a
// request up — past that nobody is there — and once it has, the attempt lives
// while it shows signs of life: the acceptance, then every frame.
const MINUTE = 60_000
const cancelledAnnounced = (announced: string[]): boolean =>
  announced.some((payload) => payload.includes('"event":"cancelled"'))
const takeUp = (f: ReturnType<typeof fixture>): void => {
  Object.assign(f.attempt(), {
    state: 'accepted', acceptedAt: new Date(), leaseExpiresAt: new Date(Date.now() + 6 * 60 * MINUTE),
  })
  f.listener.announce({ attemptId: f.attempt().id, event: 'leased', hostId: f.binding.hostId, resourceId: null })
}

test('a request no computer takes up still ends at its five-minute pickup deadline', async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout', 'setInterval', 'Date'], now: Date.now() })
  const f = fixture()
  const outcome = f.start().catch((error: unknown) => error)
  await settle()
  t.mock.timers.tick(5 * MINUTE - 1)
  await settle()
  assert.equal(f.settled.done, false, 'ended before its pickup deadline')
  t.mock.timers.tick(1)
  await settle()
  const error = await outcome
  assert.ok(error instanceof LocalInferenceDispatchError)
  assert.equal(error.notice, 'local_pickup_deadline')
  assert.equal(f.attempt().state, 'expired')
  assert.equal(f.attempt().failureReason, 'deadline_exceeded')
  assert.ok(cancelledAnnounced(f.state.announced), 'the host is told to stop')
})

test('a model that streams is never ended at five minutes, and its first token is waited for', async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout', 'setInterval', 'Date'], now: Date.now() })
  const f = fixture()
  const outcome = f.start()
  await settle()
  takeUp(f)
  await settle()
  // A large local model thinks for 25 minutes before its first token...
  t.mock.timers.tick(25 * MINUTE)
  await settle()
  assert.equal(f.settled.done, false, 'the wait for the first token was cut short')
  f.frame(1, { type: 'output_text.delta', text: 'One' })
  await settle()
  // ...then streams slowly for an hour more.
  for (let sequence = 2; sequence <= 4; sequence += 1) {
    t.mock.timers.tick(20 * MINUTE)
    await settle()
    f.frame(sequence, { type: 'output_text.delta', text: ` ${sequence}` })
    await settle()
  }
  assert.equal(f.settled.done, false, 'a model that was streaming was ended')
  f.complete('One 2 3 4')
  assert.equal((await outcome).outputText, 'One 2 3 4')
  assert.equal(cancelledAnnounced(f.state.announced), false)
})

test('a model silent for the whole idle limit after taking the request is withdrawn and named', async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout', 'setInterval', 'Date'], now: Date.now() })
  const f = fixture()
  const outcome = f.start().catch((error: unknown) => error)
  await settle()
  takeUp(f)
  await settle()
  t.mock.timers.tick(WORK_IDLE_LIMIT_MS - 1)
  await settle()
  assert.equal(f.settled.done, false, 'ended before the idle limit')
  t.mock.timers.tick(1)
  await settle()
  const error = await outcome
  assert.ok(error instanceof WorkIdleError)
  assert.equal(error.subject, f.binding.modelName)
  assert.equal(error.minutes, 30)
  assert.equal(f.attempt().state, 'expired')
  assert.equal(f.attempt().failureReason, 'idle_limit')
  assert.ok(cancelledAnnounced(f.state.announced), 'the host is told to stop generating')
})

test('Stop withdraws the attempt at once, ending with the person\'s interruption', async () => {
  const control = new AbortController()
  const f = fixture()
  const outcome = f.start({ signal: control.signal }).catch((error: unknown) => error)
  await settle()
  takeUp(f)
  await settle()
  const stop = new RunInterruption('stop')
  control.abort(stop)
  assert.equal(await outcome, stop)
  assert.equal(f.attempt().state, 'cancelled')
  assert.equal(f.attempt().failureReason, 'cancelled')
  assert.ok(cancelledAnnounced(f.state.announced), 'the host is told to stop generating')
})
