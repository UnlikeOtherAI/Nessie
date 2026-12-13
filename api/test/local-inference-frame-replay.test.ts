import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { once } from 'node:events'
import test, { type TestContext } from 'node:test'

import { connectHost, connectWorker, machineKeys, socketApp } from './local-inference-socket-harness.js'

/**
 * Frames never touch Postgres: a host's frame is verified in memory and handed
 * to the worker watching its attempt. Every database call is counted here, so
 * a row or a notification per frame fails these tests.
 */
const fixture = async (t: TestContext, options: {
  workerSecret?: string | null
  firstFrameStamp?: Promise<{ count: number }>
} = {}) => {
  const keys = machineKeys()
  const hostId = randomUUID()
  const organizationId = randomUUID()
  const attemptId = randomUUID()
  const calls: string[] = []
  const count = (name: string) => (result: unknown) => async (..._args: unknown[]) => {
    calls.push(name)
    return result
  }
  const host = { id: hostId, organizationId, publicKey: keys.publicKey, connectionEpoch: 1, executorId: null,
    transport: 'desktop', custodianUserId: randomUUID() }
  const tx = {
    $executeRaw: count('$executeRaw')(0),
    localInferenceChallenge: { updateMany: count('challenge.updateMany')({ count: 1 }) },
    localInferenceHost: { findFirst: count('host.findFirst')({ id: hostId }) },
  }
  const prisma = {
    $transaction: async (callback: (client: typeof tx) => Promise<unknown>) => { calls.push('$transaction'); return callback(tx) },
    $executeRaw: count('$executeRaw')(0),
    executor: { findFirst: count('executor.findFirst')(null) },
    localInferenceHost: {
      findFirst: count('host.findFirst')(host),
      findUnique: count('host.findUnique')({ inferenceResourceId: randomUUID() }),
    },
    localInferenceAttempt: {
      // The attempt this host already holds when it connects: relayable at once.
      findMany: count('attempt.findMany')([{ id: attemptId, dispatchFence: 1, firstFrameAt: null,
        deadlineAt: new Date(Date.now() + 300_000) }]),
      updateMany: count('attempt.updateMany')(options.firstFrameStamp ?? { count: 1 }),
    },
  }
  const { app } = await socketApp(t, { prisma, workerSecret: options.workerSecret })
  const hostSocket = await connectHost(app, {
    challenge: 'c'.repeat(43), hostId, organizationId, privateKey: keys.privateKey,
  })
  calls.length = 0
  const frame = (sequence: number, final = false, attempt = attemptId) => ({
    attemptId: attempt, data: Buffer.from(JSON.stringify({ type: 'output_text.delta', text: `t${sequence}` }))
      .toString('base64url'), dispatchFence: 1, final, sequence,
  })
  return { app, attemptId, calls, frame, hostSocket }
}

test('watched frames reach the worker while the first-frame stamp is pending', async (t) => {
  const stamp = Promise.withResolvers<{ count: number }>()
  t.after(() => stamp.resolve({ count: 1 }))
  const f = await fixture(t, { firstFrameStamp: stamp.promise })
  const worker = await connectWorker(f.app)
  worker.send({ type: 'watch', attemptId: f.attemptId, dispatchFence: 1 })
  // A pong on the same socket confirms the server processed the preceding watch.
  const pong = once(worker.socket, 'pong', { signal: AbortSignal.timeout(2_000) })
  worker.socket.ping()
  await pong
  for (let sequence = 1; sequence <= 5; sequence += 1) {
    f.hostSocket.send(f.hostSocket.frameMessage(f.frame(sequence, sequence === 5)))
    const relayed = await worker.box.next((message) => message.type === 'frame' && message.sequence === sequence)
    assert.equal(relayed.data, f.frame(sequence).data, 'The frame is relayed exactly as the host sent it.')
    assert.equal(relayed.final, sequence === 5)
  }
  // The first frame stamps the attempt once; nothing else, and never a notify.
  assert.deepEqual(f.calls, ['attempt.updateMany'])
})

test('a frame nobody watches is dropped, and only its watcher hears its own attempt', async (t) => {
  const f = await fixture(t)
  const other = await connectWorker(f.app)
  other.send({ type: 'watch', attemptId: randomUUID(), dispatchFence: 1 })
  await new Promise((resolve) => setTimeout(resolve, 20))
  f.hostSocket.send(f.hostSocket.frameMessage(f.frame(1)))
  await new Promise((resolve) => setTimeout(resolve, 100))
  assert.equal(other.box.received.filter((message) => message.type === 'frame').length, 0)
  assert.equal(f.calls.includes('$executeRaw'), false)
})

test('a replayed frame on the same connection is refused in memory, without a database call', async (t) => {
  const f = await fixture(t)
  const worker = await connectWorker(f.app)
  worker.send({ type: 'watch', attemptId: f.attemptId, dispatchFence: 1 })
  await new Promise((resolve) => setTimeout(resolve, 20))
  const message = f.hostSocket.frameMessage(f.frame(1))
  f.hostSocket.send(message)
  await worker.box.next((received) => received.type === 'frame')
  f.calls.length = 0
  f.hostSocket.send(message)
  await new Promise((resolve) => setTimeout(resolve, 100))
  assert.equal(worker.box.received.filter((received) => received.type === 'frame').length, 0)
  assert.deepEqual(f.calls, [])
})

test('a frame for an attempt this host does not hold is dropped and the host is told to stop', async (t) => {
  const f = await fixture(t)
  const worker = await connectWorker(f.app)
  const foreign = randomUUID()
  worker.send({ type: 'watch', attemptId: foreign, dispatchFence: 1 })
  await new Promise((resolve) => setTimeout(resolve, 20))
  f.hostSocket.send(f.hostSocket.frameMessage(f.frame(1, false, foreign)))
  const control = await f.hostSocket.box.next((message) => message.type === 'control')
  assert.deepEqual({ attemptId: control.attemptId, state: control.state }, { attemptId: foreign, state: 'fenced' })
  assert.equal(worker.box.received.filter((message) => message.type === 'frame').length, 0)
})

test('the worker channel requires the internal service secret', async (t) => {
  const f = await fixture(t)
  await assert.rejects(connectWorker(f.app, 'x'.repeat(40)), /401/)
  const unconfigured = await fixture(t, { workerSecret: null })
  await assert.rejects(connectWorker(unconfigured.app), /401/)
  await connectWorker(f.app)
})

test('host and worker sockets negotiate application-level beats only when requested on upgrade', async (t) => {
  const { EventEmitter } = await import('node:events')
  const { default: WebSocket } = await import('ws')
  const { LOCAL_INFERENCE_CHANNEL_BEAT_HEADER, createLocalInferenceFrameRelay } = await import('@nessie/runtime')
  const { LOCAL_INFERENCE_SOCKET_BEAT_HEADER } = await import('@nessie/schemas')
  const { attachLocalInferenceWorkerChannel } = await import('../src/services/local-inference-worker-channel.js')
  const f = await fixture(t)
  // Legacy worker without beat header gets no ready/beat messages.
  const legacyWorker = await connectWorker(f.app)
  await new Promise((resolve) => setTimeout(resolve, 40))
  assert.equal(legacyWorker.box.received.length, 0)
  // Real TCP WebSocket upgrade with beat header receives `ready` with `beatSeconds`.
  const baseUrl = await f.app.listen({ host: '127.0.0.1', port: 0 })
  const wsUrl = baseUrl.replace(/^http/, 'ws')
  const beatWorkerSocket = new WebSocket(`${wsUrl}/api/internal/local-inference/channel`, {
    headers: { authorization: `Bearer ${'w'.repeat(40)}`, [LOCAL_INFERENCE_CHANNEL_BEAT_HEADER]: '1' },
  })
  const firstMsg = await new Promise<Record<string, unknown>>((resolve, reject) => {
    beatWorkerSocket.once('message', (raw: Buffer) => resolve(JSON.parse(raw.toString()) as Record<string, unknown>))
    beatWorkerSocket.once('error', reject)
  })
  assert.equal(firstMsg.type, 'ready')
  assert.equal(typeof firstMsg.beatSeconds, 'number')
  beatWorkerSocket.terminate()
  // Direct unit check that beat interval fires on silence.
  const sent: Array<Record<string, unknown>> = []
  const fakeSocket = Object.assign(new EventEmitter(), {
    bufferedAmount: 0, readyState: 1,
    send: (raw: string) => { sent.push(JSON.parse(raw) as Record<string, unknown>) },
    ping: () => undefined, close: () => undefined, terminate: () => undefined,
  })
  attachLocalInferenceWorkerChannel(fakeSocket as never, {
    beatEnabled: true, beatIntervalMs: 30, pingIntervalMs: 60_000,
    frames: createLocalInferenceFrameRelay(), register: () => () => undefined,
  })
  await new Promise((resolve) => setTimeout(resolve, 75))
  fakeSocket.emit('close')
  assert.equal(sent[0]?.type, 'ready')
  assert.ok(sent.some((msg) => msg.type === 'beat'), 'worker channel emitted beat on silence')
  assert.equal(LOCAL_INFERENCE_SOCKET_BEAT_HEADER, 'x-nessie-local-inference-beat')
})
