import assert from 'node:assert/strict'
import crypto from 'node:crypto'
import test from 'node:test'

import { PrismaClient } from '@prisma/client'
import Fastify from 'fastify'

import { registerGlobalAuthHook } from '../src/lib/global-auth-hook.js'
import { registerLocalInferenceConsentRoutes } from '../src/routes/local-inference-consent-routes.js'
import { RateLimiter } from '../src/services/rate-limit.js'

const dbTest = process.env.DATABASE_URL ? test : test.skip

// Exercise the deployed authentication hook and real signed consent transaction.
// The owner is also the preparing editor, as in the ordinary owner-host flow.
const fixture = async (transport: 'desktop' | 'executor') => {
  const prisma = new PrismaClient()
  const organizationId = crypto.randomUUID()
  const ownerId = crypto.randomUUID()
  const keys = crypto.generateKeyPairSync('ed25519')
  await prisma.organization.create({ data: { id: organizationId, name: `consent-auth-${organizationId}` } })
  await prisma.user.create({ data: { id: ownerId, email: `${ownerId}@test.local`, displayName: 'Host owner' } })
  await prisma.organizationMember.create({ data: { organizationId, userId: ownerId, role: 'member' } })
  const agent = await prisma.agent.create({ data: {
    organizationId, ownerUserId: ownerId, name: 'Local assistant', role: 'assistant',
  } })
  const executor = transport === 'executor' ? await prisma.executor.create({ data: {
    organizationId, pairingOwnerUserId: ownerId, label: 'Owner computer', scopeKind: 'private', status: 'online',
    machinePublicKey: keys.publicKey.export({ format: 'der', type: 'spki' }).subarray(-32).toString('base64url'),
  } }) : null
  const host = await prisma.localInferenceHost.create({ data: {
    organizationId, custodianUserId: ownerId, displayLabel: 'Owner computer', transport,
    ...(executor ? { executorId: executor.id } : {
      publicKey: keys.publicKey.export({ format: 'pem', type: 'spki' }).toString(),
      publicKeyFingerprint: crypto.randomUUID(),
    }),
  } })
  const binding = await prisma.agentLocalInferenceBinding.create({ data: {
    organizationId, agentId: agent.id, hostId: host.id, agentEditRevision: agent.updatedAt,
    modelName: 'gemma4:26b', manifestDigest: 'a'.repeat(64), capabilitySnapshot: { capabilities: ['text'] },
    numCtx: 8192, policyVersion: 0, preparedEditorUserId: ownerId, preparedEditorTokenVersion: 0,
    hostAuthorizationRevision: host.authorizationRevision, hostConnectionEpoch: host.connectionEpoch,
  } })
  const challenge = await prisma.localInferenceChallenge.create({ data: {
    organizationId, bindingId: binding.id, hostId: host.id, digest: crypto.randomUUID(),
    subjectDigest: crypto.randomUUID(), expiresAt: new Date(Date.now() + 60_000),
  } })
  const signature = crypto.sign(null, Buffer.from(
    `nessie-local-inference-consent-v1\n${challenge.id}\n${binding.id}\n${host.id}`,
  ), keys.privateKey).toString('base64url')
  const app = Fastify({ logger: false })
  registerGlobalAuthHook(app, {
    config: { api: { rateLimit: {
      publicRouteIp: { max: 100, windowMs: 60_000 },
      agentWriteIp: { max: 100, windowMs: 60_000 },
    } } } as never,
    prisma,
    rateLimiter: new RateLimiter(prisma),
    authenticateRequest: async (_request, reply) => {
      reply.code(401).send({ error: 'Browser session required' })
      return null
    },
  })
  registerLocalInferenceConsentRoutes(app, {
    prisma,
    requireActorContext: () => { throw new Error('Machine consent must not ask for a browser actor') },
    requireUserActor: () => { throw new Error('Machine consent must not ask for a browser actor') },
  } as never)
  const confirm = (url: string, signed = signature) => app.inject({
    method: 'POST', url, payload: { challengeId: challenge.id, signature: signed },
  })
  const close = async () => {
    await app.close()
    await prisma.localInferenceChallenge.deleteMany({ where: { organizationId } })
    await prisma.agentLocalInferenceBinding.deleteMany({ where: { organizationId } })
    await prisma.localInferenceHost.deleteMany({ where: { organizationId } })
    await prisma.organization.delete({ where: { id: organizationId } })
    await prisma.user.delete({ where: { id: ownerId } })
    await prisma.$disconnect()
  }
  return { agent, app, binding, challenge, close, confirm, host, prisma }
}

for (const transport of ['desktop', 'executor'] as const) {
  dbTest(`${transport} machine consent succeeds without a browser token and remains inactive`, async () => {
    const f = await fixture(transport)
    try {
      const url = transport === 'executor'
        ? `/api/local-inference/hosts/${f.host.id}/confirm`
        : `/api/agents/${f.agent.id}/local-inference/confirm`
      const confirmed = await f.confirm(url)
      assert.equal(confirmed.statusCode, 200, confirmed.body)
      assert.equal(confirmed.headers['cache-control'], 'no-store')
      assert.deepEqual(confirmed.json().data, { bindingId: f.binding.id })
      const replay = await f.confirm(url)
      assert.equal(replay.statusCode, 200, replay.body)
      const binding = await f.prisma.agentLocalInferenceBinding.findUniqueOrThrow({ where: { id: f.binding.id } })
      assert.equal(binding.status, 'consented_pending_activation')
      const agent = await f.prisma.agent.findUniqueOrThrow({ where: { id: f.agent.id } })
      assert.equal(agent.localInferenceBindingId, null, 'only Designer Save may select the local lane')
      const prepare = await f.app.inject({ method: 'POST', url: `/api/agents/${f.agent.id}/local-inference/prepare`,
        payload: { hostId: f.host.id, modelName: 'gemma4:26b', manifestDigest: 'a'.repeat(64) } })
      assert.equal(prepare.statusCode, 401, 'browser preparation remains authenticated')
    } finally { await f.close() }
  })
}

dbTest('executor consent refuses forged signatures, the wrong host and expired challenges', async () => {
  const f = await fixture('executor')
  try {
    const url = `/api/local-inference/hosts/${f.host.id}/confirm`
    const forged = await f.confirm(url, Buffer.alloc(64).toString('base64url'))
    assert.equal(forged.statusCode, 403, forged.body)
    assert.equal(forged.json().error.code, 'SIGNATURE_INVALID')
    const wrongHost = await f.confirm(`/api/local-inference/hosts/${crypto.randomUUID()}/confirm`)
    assert.equal(wrongHost.statusCode, 409, wrongHost.body)
    assert.equal(wrongHost.json().error.code, 'CHALLENGE_INVALID')
    await f.prisma.localInferenceChallenge.update({ where: { id: f.challenge.id },
      data: { expiresAt: new Date(Date.now() - 1_000) } })
    const expired = await f.confirm(url)
    assert.equal(expired.statusCode, 409, expired.body)
    assert.equal(expired.json().error.code, 'CHALLENGE_INVALID')
    const binding = await f.prisma.agentLocalInferenceBinding.findUniqueOrThrow({ where: { id: f.binding.id } })
    assert.equal(binding.status, 'pending')
    assert.equal(binding.consentedAt, null)
  } finally { await f.close() }
})
