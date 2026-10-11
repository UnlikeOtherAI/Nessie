import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import test from 'node:test'

import { signLocalInferenceEnvelope, verifyLocalInferenceEnvelope } from '@nessie/local-inference-host'

import { createLocalInferenceDaemonApi, LocalInferenceApiError, type LocalInferenceFrame } from '../src/local-inference-api.js'
import { LocalInferenceFrameDelivery } from '../src/local-inference-frame-delivery.js'
import { LocalInferenceHostLoop } from '../src/local-inference-host.js'
import type { LocalInferenceFailure } from '../src/local-inference-failure.js'
import {
  HOST_ID, ORG_ID, ATTEMPT_ID, coordinatorFixture, machineKeys, attempt, ollama, receiptJournal, apiFor,
} from './fixtures/local-inference-host.js'

type FrameRequest = Parameters<ReturnType<typeof createLocalInferenceDaemonApi>['submitFrame']>[0]
const frameEvent = (frame: LocalInferenceFrame): { type: string; text?: string; message?: string } => (
  JSON.parse(Buffer.from(frame.data, 'base64url').toString('utf8')) as { type: string; text?: string; message?: string }
)
const ack = () => new Response(JSON.stringify({ data: { acknowledged: true } }))
const networkError = () => new TypeError('private-url?key=secret', { cause: { code: 'UND_ERR_CONNECT_TIMEOUT' } })

const fixture = async (t: test.TestContext, input: {
  frame: (request: FrameRequest, signal: AbortSignal) => Promise<Response>
  lines?: unknown[]
  control?: 'active' | 'cancelled'
  loseResultAck?: boolean
}) => {
  const keys = machineKeys()
  const coordinator = await coordinatorFixture(t)
  const { journal } = receiptJournal()
  const { api, calls } = apiFor(attempt())
  const requests: FrameRequest[] = []
  const failures: Array<LocalInferenceFailure & { generationTerminated: boolean }> = []
  const relay = createLocalInferenceDaemonApi({ apiBaseUrl: 'https://nessie.test', requestTimeoutMs: 100,
    fetchImpl: async (_url, init) => {
      const request = JSON.parse(String(init.body)) as FrameRequest
      requests.push(request)
      assert.equal(verifyLocalInferenceEnvelope({
        body: request.frame, envelope: request.envelope, machinePublicKey: keys.publicKey,
      }).ok, true)
      return input.frame(request, init.signal as AbortSignal)
    },
  })
  api.submitFrame = relay.submitFrame
  api.control = async () => ({ state: input.control ?? 'active' })
  if (input.loseResultAck) {
    const submitResult = api.submitResult
    let dropped = false
    api.submitResult = async (request) => {
      const result = await submitResult(request)
      if (!dropped) { dropped = true; throw new LocalInferenceApiError('LOCAL_INFERENCE_API_UNREACHABLE') }
      return result
    }
  }
  let chatCalls = 0
  let chatSignal: AbortSignal | undefined
  const loop = new LocalInferenceHostLoop({
    api, coordinator, journal, isPaused: () => false, controlIntervalMs: input.control ? 5 : 1_000,
    origin: 'http://127.0.0.1:11434',
    identity: { connectionEpoch: '1', hostId: HOST_ID, machinePrivateKey: keys.privateKey, organizationId: ORG_ID },
    fetchImpl: (url, init) => {
      if (url.endsWith('/api/chat')) { chatCalls += 1; chatSignal = init.signal }
      return ollama(input.lines ?? [
        { done: false, message: { content: 'hello ' }, model: 'local:latest' },
        { done: true, message: { content: 'world' }, model: 'local:latest', done_reason: 'stop' },
      ])(url, init)
    },
    onFailure: (failure) => { failures.push(failure) },
  })
  return { loop, coordinator, calls, requests, failures, chatCalls: () => chatCalls, chatSignal: () => chatSignal }
}

test('a lost frame ACK replays the same logical bytes with a new signature and one generation', async (t) => {
  const committed = new Map<number, string>()
  let dropped = false
  const f = await fixture(t, { frame: async ({ frame }) => {
    const digest = createHash('sha256').update(Buffer.from(frame.data, 'base64url')).digest('hex')
    if (committed.has(frame.sequence)) assert.equal(committed.get(frame.sequence), digest)
    committed.set(frame.sequence, digest)
    if (!dropped) { dropped = true; throw networkError() }
    return ack()
  } })
  assert.deepEqual(await f.loop.pollOnce(), { attemptId: ATTEMPT_ID, kind: 'completed' })
  // Both deltas of this short stream travel as one coalesced frame.
  assert.deepEqual(f.requests.map((request) => request.frame.sequence), [1, 1])
  assert.deepEqual(f.requests.map((request) => request.envelope.sequence), [1, 2])
  assert.deepEqual(f.requests[0]?.frame, f.requests[1]?.frame)
  assert.equal(f.requests[0]?.envelope.bodyDigest, f.requests[1]?.envelope.bodyDigest)
  assert.equal(frameEvent(f.requests[0]!.frame).text, 'hello world')
  assert.equal(committed.size, 1)
  assert.equal(f.chatCalls(), 1)
  assert.equal(f.calls.results[0]?.receipt.result.content, 'hello world')
  assert.equal(f.calls.results[0]?.receipt.result.finishReason, 'stop')
  assert.deepEqual(f.failures, [])
})

test('exhausted relay retries drain the same terminal stream but report an honest delivery failure', async (t) => {
  const f = await fixture(t, { frame: async ({ frame }) => {
    if (frameEvent(frame).type === 'response.error') return ack()
    throw networkError()
  } })
  await f.loop.pollOnce()
  assert.equal(f.chatCalls(), 1)
  assert.deepEqual(f.requests.map((request) => request.frame.sequence), [1, 1, 1, 2])
  assert.equal(frameEvent(f.requests[3]!.frame).message, 'local_inference_delivery_failed')
  assert.equal(f.calls.results[0]?.receipt.result.finishReason, 'error')
  assert.equal(f.calls.results[0]?.receipt.result.content, null)
  assert.equal(f.failures[0]?.category, 'relay')
  assert.equal(f.failures[0]?.apiCode, 'LOCAL_INFERENCE_API_UNREACHABLE')
  assert.equal(f.failures[0]?.transportCode, 'UND_ERR_CONNECT_TIMEOUT')
  assert.equal(f.failures[0]?.generationTerminated, true)
  assert.doesNotMatch(JSON.stringify(f.failures), /private-url|secret|hello|world/)
  assert.equal(await f.coordinator.healthReason(), null)
  const next = await f.coordinator.acquire('other-host')
  assert.ok(next)
  await next.releaseIdle()
})

test('an incomplete drain remains uncertain and never retries Ollama', async (t) => {
  const f = await fixture(t, { lines: [{ done: false, message: { content: 'hello' } }], frame: async ({ frame }) => {
    if (frameEvent(frame).type === 'response.error') return ack()
    throw networkError()
  } })
  await f.loop.pollOnce()
  assert.equal(f.chatCalls(), 1)
  assert.equal(f.failures[0]?.generationTerminated, false)
  assert.equal(await f.coordinator.healthReason(), 'termination_uncertain')
  assert.equal(await f.coordinator.acquire('other-host'), null)
  assert.equal(f.chatSignal()?.aborted, true)
})

test('a definitive fenced response is never retried as a new generation or terminal proof', async (t) => {
  const f = await fixture(t, { frame: async () => new Response(JSON.stringify({
    error: { code: 'LOCAL_ATTEMPT_FENCED' },
  }), { status: 409 }) })
  await f.loop.pollOnce()
  assert.equal(f.requests.filter(({ frame }) => frame.sequence === 1).length, 1)
  assert.equal(f.chatCalls(), 1)
  assert.equal(f.failures[0]?.apiCode, 'LOCAL_ATTEMPT_FENCED')
  assert.equal(f.failures[0]?.generationTerminated, false)
  assert.equal(await f.coordinator.healthReason(), 'termination_uncertain')
})

test('signed cancellation stops an ambiguous retry before another frame transmission', async (t) => {
  const f = await fixture(t, { control: 'cancelled', frame: async ({ frame }) => {
    if (frameEvent(frame).type === 'response.error') return ack()
    throw networkError()
  } })
  await f.loop.pollOnce()
  assert.equal(f.requests.filter(({ frame }) => frame.sequence === 1).length, 1)
  assert.equal(f.failures[0]?.code, 'cancelled')
  assert.equal(f.failures[0]?.generationTerminated, false)
  assert.equal(f.chatSignal()?.aborted, true)
})

test('two active generations cannot reorder a frame purpose while the first delivery retries', async () => {
  const keys = machineKeys()
  const requests: FrameRequest[] = []
  let release!: () => void
  let held!: () => void
  const blocked = new Promise<void>((resolve) => { release = resolve })
  const started = new Promise<void>((resolve) => { held = resolve })
  let sequence = 0
  const delivery = new LocalInferenceFrameDelivery({
    envelope: (frame) => signLocalInferenceEnvelope({
      body: frame, machinePrivateKey: keys.privateKey,
      header: { connectionEpoch: '1', hostId: HOST_ID, organizationId: ORG_ID,
        protocolVersion: 1, purpose: 'frames', sentAt: new Date().toISOString(), sequence: ++sequence },
    }),
    api: { submitFrame: async (request) => {
      requests.push(request)
      if (requests.length === 1) { held(); await blocked; throw new LocalInferenceApiError('LOCAL_INFERENCE_API_UNREACHABLE') }
      return { acknowledged: true }
    } },
  })
  const frame = { attemptId: ATTEMPT_ID, data: 'e30', dispatchFence: 1, sequence: 1 }
  const first = delivery.submit(frame)
  await started
  const second = delivery.submit({ ...frame, attemptId: HOST_ID })
  assert.equal(requests.length, 1)
  release()
  await Promise.all([first, second])
  assert.deepEqual(requests.map((request) => request.envelope.sequence), [1, 2, 3])
  assert.deepEqual(requests.slice(0, 2).map((request) => request.frame), [frame, frame])
  assert.equal(requests[2]?.frame.attemptId, HOST_ID)
})

test('a lost terminal receipt ACK replays the durable success without an error frame or another generation', async (t) => {
  const f = await fixture(t, { frame: async () => ack(), loseResultAck: true })
  await f.loop.pollOnce()
  await f.loop.pollOnce()
  assert.equal(f.chatCalls(), 1)
  assert.deepEqual(f.requests.map(({ frame }) => frameEvent(frame).type), ['output_text.delta'])
  assert.equal(f.calls.results.length, 2)
  assert.deepEqual(f.calls.results[0]?.receipt, f.calls.results[1]?.receipt)
  assert.equal(f.calls.results[1]?.receipt.result.finishReason, 'stop')
  assert.equal(f.calls.results[1]?.receipt.result.content, 'hello world')
  assert.equal(f.failures[0]?.generationTerminated, true)
  assert.equal(await f.coordinator.healthReason(), null)
})
