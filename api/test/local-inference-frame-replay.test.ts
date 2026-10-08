import assert from 'node:assert/strict'
import { createHash, generateKeyPairSync, randomUUID } from 'node:crypto'
import test, { type TestContext } from 'node:test'
import Fastify from 'fastify'
import { signLocalInferenceEnvelope } from '@nessie/local-inference-host'
import { registerLocalInferenceAttemptRoutes } from '../src/routes/local-inference-attempt-routes.js'

const keyPair = generateKeyPairSync('ed25519')
const machinePrivateKey = keyPair.privateKey.export({ type: 'pkcs8', format: 'der' }).toString('base64url')
const publicKey = keyPair.publicKey.export({ type: 'spki', format: 'pem' }).toString()

const fixture = async (t: TestContext) => {
  const hostId = randomUUID()
  const organizationId = randomUUID()
  const attemptId = randomUUID()
  const runId = randomUUID()
  const host = { id: hostId, organizationId, publicKey, connectionEpoch: 1, executorId: null, transport: 'desktop' }
  const frames = new Map<number, { digest: string; encryptedData: Uint8Array; acknowledgedAt: Date | null }>()
  let lastEnvelopeSequence = 0n
  let current = true
  let created = 0
  const tx = {
    $executeRaw: async () => 0,
    $queryRaw: async () => [],
    run: { findUnique: async () => ({ status: 'running', cancelRequestedAt: null }) },
    localInferenceAttempt: {
      findFirst: async ({ where }: { where: { id: string; hostId: string; dispatchFence?: number } }) => {
        assert.equal(where.id, attemptId)
        assert.equal(where.hostId, hostId)
        return current && (where.dispatchFence === undefined || where.dispatchFence === 1)
          ? { id: attemptId, runId, dispatchFence: 1, state: 'leased', deadlineAt: new Date(Date.now() + 300_000),
            leaseExpiresAt: new Date(Date.now() + 60_000) } : null
      },
    },
    localInferenceFrame: {
      findFirst: async ({ where }: { where: { attemptId: string; dispatchFence: number; sequence: number } }) => {
        assert.equal(where.attemptId, attemptId)
        assert.equal(where.dispatchFence, 1)
        return frames.get(where.sequence) ?? null
      },
      findMany: async ({ where }: { where: { attemptId: string; dispatchFence: number; acknowledgedAt: null } }) => {
        assert.equal(where.attemptId, attemptId)
        assert.equal(where.dispatchFence, 1)
        assert.equal(where.acknowledgedAt, null)
        return [...frames.values()].filter((frame) => frame.acknowledgedAt === null)
      },
      create: async ({ data }: { data: { digest: string; sequence: number; encryptedData: Uint8Array } }) => {
        if (frames.has(data.sequence)) throw new Error('unique constraint')
        frames.set(data.sequence, { ...data, acknowledgedAt: null })
        created += 1
      },
    },
    localInferenceHostSequence: {
      findUnique: async () => lastEnvelopeSequence ? { lastSequence: lastEnvelopeSequence } : null,
      upsert: async ({ create }: { create: { lastSequence: bigint } }) => {
        lastEnvelopeSequence = create.lastSequence
      },
    },
  }
  const prisma = {
    $transaction: async (callback: (client: typeof tx) => Promise<unknown>) => callback(tx),
    executor: { findFirst: async () => null },
    localInferenceHost: { findFirst: async () => host },
  }
  const app = Fastify()
  t.after(() => app.close())
  registerLocalInferenceAttemptRoutes(app, {
    prisma, encryptionKeyRing: { activeVersion: 'fixture', keys: { fixture: 'fixture-secret' } },
  } as never)
  let envelopeSequence = 0
  const submit = (sequence: number, text = `frame-${sequence}`) => {
    const frame = { attemptId, dispatchFence: 1, sequence, data: Buffer.from(text).toString('base64url') }
    return app.inject({
      method: 'POST', url: '/api/local-inference/daemon/attempts/frame',
      payload: {
        frame,
        envelope: signLocalInferenceEnvelope({
          body: frame, machinePrivateKey,
          header: {
            connectionEpoch: '1', hostId, organizationId, protocolVersion: 1, purpose: 'frames',
            sentAt: new Date().toISOString(), sequence: ++envelopeSequence,
          },
        }),
      },
    })
  }
  return { frames, submit, created: () => created, fence: () => { current = false } }
}

test('a lost acknowledgement of the eighth frame replays without consuming window credit', async (t) => {
  const state = await fixture(t)
  for (let sequence = 1; sequence <= 8; sequence += 1) {
    assert.equal((await state.submit(sequence)).statusCode, 200)
  }
  const replay = await state.submit(8)
  assert.equal(replay.statusCode, 200)
  assert.equal(state.created(), 8)
  assert.equal(state.frames.size, 8)
  const ninth = await state.submit(9)
  assert.equal(ninth.statusCode, 409)
  assert.equal(ninth.json().error.code, 'LOCAL_FRAME_OVERFLOW')
  state.frames.get(1)!.acknowledgedAt = new Date()
  assert.equal((await state.submit(9)).statusCode, 200)
  assert.equal(state.created(), 9)
})

test('conflicting replay is fenced even when the unacknowledged window is full', async (t) => {
  const state = await fixture(t)
  for (let sequence = 1; sequence <= 8; sequence += 1) await state.submit(sequence)
  const conflict = await state.submit(8, 'changed bytes')
  assert.equal(conflict.statusCode, 409)
  assert.equal(conflict.json().error.code, 'LOCAL_ATTEMPT_FENCED')
  assert.equal(state.created(), 8)
  assert.equal(state.frames.get(8)!.digest, createHash('sha256').update('frame-8').digest('hex'))
})

test('an acknowledged replay remains idempotent while an inactive attempt remains fenced', async (t) => {
  const state = await fixture(t)
  assert.equal((await state.submit(1)).statusCode, 200)
  state.frames.get(1)!.acknowledgedAt = new Date()
  assert.equal((await state.submit(1)).statusCode, 200)
  state.fence()
  const fenced = await state.submit(1)
  assert.equal(fenced.statusCode, 409)
  assert.equal(fenced.json().error.code, 'LOCAL_ATTEMPT_FENCED')
  assert.equal(state.created(), 1)
})
