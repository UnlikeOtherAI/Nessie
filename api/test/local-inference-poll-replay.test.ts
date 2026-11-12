import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import test from 'node:test'
import { sealLocalInferenceAttempt } from '@nessie/runtime'

import { KEY_RING, connectHost, machineKeys, socketApp } from './local-inference-socket-harness.js'

test('a claim replayed by request id settles identically, including a paused no-invoke fence', async (t) => {
  const keys = machineKeys()
  const hostId = randomUUID()
  const organizationId = randomUUID()
  const requestId = randomUUID()
  const attemptId = randomUUID()
  const runId = randomUUID()
  const admission = { id: randomUUID(), attemptId, fence: randomUUID(), resourceId: randomUUID(), state: 'running' }
  let paused = false
  const deadlineAt = new Date(Date.now() + 300_000)
  const host = { id: hostId, organizationId, publicKey: keys.publicKey, connectionEpoch: 1, executorId: null,
    transport: 'desktop' }
  const tx = {
    $executeRaw: async () => 0,
    $queryRaw: async () => [],
    run: { findUnique: async () => ({ status: 'running', cancelRequestedAt: null }) },
    localInferenceChallenge: { updateMany: async () => ({ count: 1 }) },
    localInferenceHost: { findFirst: async ({ where }: { where: { pausedAt?: null } }) =>
      paused && where.pausedAt === null ? null : host },
    localInferenceResource: { findUnique: async () => ({ pausedAt: paused ? new Date() : null, healthReason: null }) },
    inferenceResourceAdmission: { findUnique: async () => admission },
    localInferenceAttempt: {
      findFirst: async () => ({ id: attemptId, runId, state: 'leased',
        deadlineAt: new Date(Date.now() + 300_000), leaseExpiresAt: new Date(Date.now() + 60_000) }),
      findUnique: async ({ where }: { where: { pollRequestId: string } }) => {
        assert.equal(where.pollRequestId, requestId)
        return {
          id: attemptId, hostId, hostEpoch: 1, resourceAdmissionId: admission.id, dispatchFence: 3,
          encryptedRequest: paused ? new Uint8Array([0]) : sealLocalInferenceAttempt(KEY_RING,
            { attemptId, deadlineAt, messages: [{ role: 'user', content: 'private prompt' }] }),
        }
      },
      findMany: async () => { throw new Error('A replay must never select another queued attempt.') },
    },
  }
  const prisma = {
    $transaction: async (fn: (client: typeof tx) => Promise<unknown>) => fn(tx),
    executor: { findFirst: async () => null },
    localInferenceHost: { findFirst: async () => host, findUnique: async () => ({ inferenceResourceId: null }) },
    localInferenceAttempt: { findMany: async () => [] },
  }
  const { app } = await socketApp(t, { prisma })
  const socket = await connectHost(app, { challenge: 'c'.repeat(43), hostId, organizationId, privateKey: keys.privateKey })
  const first = await socket.request('claim', { requestId })
  assert.equal(first.type, 'response')
  assert.deepEqual((first.data as { admission: unknown }).admission,
    { admissionId: admission.id, fence: admission.fence, resourceId: admission.resourceId })
  assert.equal((first.data as { dispatchFence: number }).dispatchFence, 3)
  const repeated = await socket.request('claim', { requestId })
  assert.deepEqual(repeated.data, first.data)
  paused = true
  const draining = await socket.request('claim', { requestId })
  assert.equal((draining.data as { dispatchFence: null }).dispatchFence, null)
  const admissionOf = (answer: { data?: unknown }) => (answer.data as { admission: unknown }).admission
  assert.deepEqual(admissionOf(draining), admissionOf(first))
  assert.deepEqual((draining.data as { attempt: unknown }).attempt, { attemptId },
    'settlement replay must neither decrypt the invalid ciphertext nor return prompt fields')
})
