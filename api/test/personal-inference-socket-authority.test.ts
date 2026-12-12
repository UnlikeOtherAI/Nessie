import assert from 'node:assert/strict'
import { createHash, randomBytes, randomUUID } from 'node:crypto'
import test from 'node:test'
import { createUoaHumanAdmission, type HumanAuthorityAdmission } from '@nessie/runtime'
import { personalAdmissionFixture } from './fixtures/personal-inference-admission.js'
import { socketApp, connectHost } from './local-inference-socket-harness.js'

const dbTest = process.env.DATABASE_URL ? test : test.skip

dbTest('a signed socket keeps its epoch and original queued attempt through an identity outage', async t => {
  const f = await personalAdmissionFixture(t)
  const base = createUoaHumanAdmission(f.prisma)
  let unavailable = false
  const admission: HumanAuthorityAdmission = Object.assign(
    (scope: Parameters<HumanAuthorityAdmission>[0]) => base(scope), {
      prepare: async (scope: Parameters<HumanAuthorityAdmission['prepare']>[0]) => unavailable
        ? { decision: { status: 'unavailable' as const } } : base.prepare(scope),
      consume: base.consume,
    })
  const { app } = await socketApp(t, { prisma: f.prisma, config: f.config,
    humanAuthority: admission, encryptionKeyRing: f.ring })
  const challenge = randomBytes(32).toString('base64url')
  await f.prisma.ephemeralAuthToken.create({ data: {
    kind: 'local_inference_challenge', lookupKey: createHash('sha256').update(challenge).digest('hex'),
    subjectId: f.host.id, organizationId: f.seed.organizationId, expiresAt: new Date(Date.now() + 60_000),
    payload: { id: randomUUID(), bindingId: null, connectionEpoch: 1, purpose: 'daemon', subjectDigest: 'socket-authority-test' },
  } })
  const host = await connectHost(app, { hostId: f.host.id, organizationId: f.seed.organizationId,
    privateKey: f.companion.privateKey, challenge, executorConnectionEpoch: '1' })
  t.after(() => { host.socket.close() })
  const before = await f.prisma.localInferenceAttempt.findUniqueOrThrow({ where: { id: f.attempt.id } })
  const poll = { requestId: randomUUID(), inferenceSource: f.source }
  unavailable = true
  const refused = await host.request('claim', poll)
  assert.equal(refused.type, 'error')
  assert.equal(refused.status, 503)
  assert.equal(host.socket.readyState, 1)
  const held = await f.prisma.localInferenceAttempt.findUniqueOrThrow({ where: { id: f.attempt.id } })
  assert.equal(held.state, before.state)
  assert.equal(held.dispatchFence, before.dispatchFence)
  assert.deepEqual(held.encryptedRequest, before.encryptedRequest)
  unavailable = false
  const recovered = await host.request('claim', poll)
  assert.equal(recovered.type, 'response')
  assert.ok((recovered.data as { attempt?: unknown }).attempt)
  assert.equal(host.socket.readyState, 1)
  assert.equal((await f.prisma.localInferenceHost.findUniqueOrThrow({ where: { id: f.host.id } })).connectionEpoch, 1)
})
