import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import test, { type TestContext } from 'node:test'

import { connectHost, connectWorker, machineKeys, socketApp } from './local-inference-socket-harness.js'

/**
 * Frames recheck durable authority, but never store their payload or emit a
 * database notification. Only the first frame stamps the attempt.
 */
const fixture = async (t: TestContext, options: { workerSecret?: string | null } = {}) => {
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
    localInferenceAttempt: {
      findFirst: count('attempt.findFirst')({ id: attemptId }),
      updateMany: count('attempt.updateMany')({ count: 1 }),
    },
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
      updateMany: count('attempt.updateMany')({ count: 1 }),
    },
  }
  const { app } = await socketApp(t, { prisma, ...options })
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

test('a watched frame reaches the worker within 50 ms with no row and no notification', async (t) => {
  const f = await fixture(t)
  const worker = await connectWorker(f.app)
  worker.send({ type: 'watch', attemptId: f.attemptId, dispatchFence: 1 })
  await new Promise((resolve) => setTimeout(resolve, 20))
  for (let sequence = 1; sequence <= 5; sequence += 1) {
    const sentAt = Date.now()
    f.hostSocket.send(f.hostSocket.frameMessage(f.frame(sequence, sequence === 5)))
    const relayed = await worker.box.next((message) => message.type === 'frame' && message.sequence === sequence)
    assert.ok(Number(relayed.at) - sentAt < 50, `frame ${sequence} took ${Number(relayed.at) - sentAt} ms`)
    assert.equal(relayed.data, f.frame(sequence).data, 'The frame is relayed exactly as the host sent it.')
    assert.equal(relayed.final, sequence === 5)
  }
  assert.equal(f.calls.filter(name => name === 'attempt.updateMany').length, 1)
  assert.equal(f.calls.filter(name => name === 'attempt.findFirst').length, 5)
  assert.equal(f.calls.filter(name => name === 'host.findFirst').length, 5)
  assert.equal(f.calls.includes('$executeRaw'), false)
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
