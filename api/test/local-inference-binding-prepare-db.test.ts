import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import test from 'node:test'

import Fastify, { type FastifyInstance, type LightMyRequestResponse } from 'fastify'
import { PrismaClient } from '@prisma/client'
import { seedLocalOrganizationPrincipals } from './support/local-principals.js'
import { AGENT_MANAGEMENT_ERROR_CODES, AgentManagementError } from '@nessie/team-admin'
import { LOCAL_INFERENCE_ENABLED_SETTING_KEY } from '@nessie/runtime'
import { parseOrganizationId, parseTeamId, type AuthorizedActionContext } from '@nessie/schemas'

import { registerLocalInferenceBindingRoutes } from '../src/routes/local-inference-binding-routes.js'
import { updateAgentRecord } from '../src/services/agent-management.js'

/**
 * Choosing a model on one's own computer is prepare-then-Save, with no step on
 * the computer itself (docs/standards/local-ollama-agents.md → "Selection").
 * The remaining guard is owner-host-only, enforced on the server: only the
 * host's custodian may prepare a binding, only for their own agent, only for a
 * model that computer currently reports, and only the same person's Save
 * activates it. Real routes, the real agent writer and a real database.
 */
const dbTest = process.env.DATABASE_URL ? test : test.skip

const MODEL = 'qwen3.8-flash-next-gsq-rco-iq3_s'
const DIGEST = 'c'.repeat(64)

const seed = async (prisma: PrismaClient) => {
  const organizationId = randomUUID()
  const ownerId = randomUUID()
  const adminId = randomUUID()
  const otherId = randomUUID()
  await prisma.organization.create({ data: { id: organizationId, name: `local-prepare-${organizationId}` } })
  await prisma.user.createMany({ data: [
    { displayName: 'Computer owner', email: `${ownerId}@test.local`, id: ownerId },
    { displayName: 'Organisation admin', email: `${adminId}@test.local`, id: adminId },
    { displayName: 'Another member', email: `${otherId}@test.local`, id: otherId },
  ] })
  await prisma.organizationMember.createMany({ data: [
    { organizationId, role: 'member', userId: ownerId },
    { organizationId, role: 'admin', userId: adminId },
    { organizationId, role: 'member', userId: otherId },
  ] })
  await seedLocalOrganizationPrincipals(prisma, organizationId, [ownerId, adminId, otherId])
  const project = await prisma.project.create({ data: { name: 'Local anchor', organizationId } })
  const team = await prisma.team.create({ data: { name: 'Local team', projectId: project.id } })
  await prisma.teamMember.createMany({ data: [ownerId, adminId, otherId].map(userId => ({
    teamId: team.id, userId, role: 'member' as const,
  })) })
  const agentOf = (ownerUserId: string, name: string) => prisma.agent.create({ data: {
    name, organizationId, ownerUserId, projectId: project.id, role: 'assistant', teamId: team.id,
  } })
  const agent = await agentOf(ownerId, 'Owner helper')
  const otherAgent = await agentOf(otherId, 'Other helper')
  const now = new Date()
  const host = await prisma.localInferenceHost.create({ data: {
    custodianUserId: ownerId, displayLabel: 'Owner computer', organizationId,
    publicKey: `public-key-${organizationId}`, publicKeyFingerprint: `fingerprint-${organizationId}`,
    transport: 'desktop', lastSeenAt: now, inventoryObservedAt: now,
    inventory: [{
      capabilities: ['text', 'tools'], manifestDigest: DIGEST, name: MODEL, numCtxCap: 8192,
      remoteHost: null, remoteModel: null, reportedAt: now.toISOString(), sizeBytes: 1,
    }],
  } })
  await prisma.scopedSetting.create({ data: {
    key: LOCAL_INFERENCE_ENABLED_SETTING_KEY, locked: false, organizationId, scope: 'organization',
    updatedByUserId: adminId, value: true,
  } })
  return { adminId, agent, host, organizationId, otherAgent, otherId, ownerId, team }
}

type Fixture = Awaited<ReturnType<typeof seed>>

const cleanup = async (prisma: PrismaClient, f: Fixture) => {
  await prisma.agent.updateMany({
    where: { organizationId: f.organizationId }, data: { localInferenceBindingId: null },
  })
  await prisma.agentLocalInferenceBinding.deleteMany({ where: { organizationId: f.organizationId } })
  await prisma.localInferenceHost.deleteMany({ where: { organizationId: f.organizationId } })
  await prisma.localInferencePolicyVersion.deleteMany({ where: { organizationId: f.organizationId } })
  await prisma.scopedSetting.deleteMany({ where: { organizationId: f.organizationId } })
  await prisma.agent.deleteMany({ where: { organizationId: f.organizationId } })
  await prisma.organization.deleteMany({ where: { id: f.organizationId } })
  await prisma.user.deleteMany({ where: { id: { in: [f.ownerId, f.adminId, f.otherId] } } })
}

const actorFor = (f: Fixture, userId: string, roles: string[]): AuthorizedActionContext => ({
  actionContext: { requestId: `req-${randomUUID()}`, teamId: parseTeamId(f.team.id) },
  actor: { actorId: userId, actorType: 'user', roles },
  tenant: { organizationId: parseOrganizationId(f.organizationId), teamId: parseTeamId(f.team.id) },
})

type PrepareBody = Partial<{ hostId: string; manifestDigest: string; modelName: string }>

const withRoutes = async (run: (input: {
  app: FastifyInstance
  f: Fixture
  prepare: (agentId: string, body?: PrepareBody) => Promise<LightMyRequestResponse>
  prisma: PrismaClient
  state: { actor: AuthorizedActionContext }
}) => Promise<void>) => {
  // A native install decides entitlement from the local membership row.
  const uoa = { config: process.env.UOA_CONFIG_URL, domain: process.env.UOA_DOMAIN }
  delete process.env.UOA_DOMAIN
  delete process.env.UOA_CONFIG_URL
  const prisma = new PrismaClient()
  const f = await seed(prisma)
  const app = Fastify({ logger: false })
  const state = { actor: actorFor(f, f.ownerId, ['member']) }
  registerLocalInferenceBindingRoutes(app, {
    prisma,
    requireActorContext: () => state.actor,
    requireUserActor: () => true,
  } as never)
  const prepare = (agentId: string, body: PrepareBody = {}) => app.inject({
    method: 'POST',
    payload: { hostId: f.host.id, manifestDigest: DIGEST, modelName: MODEL, ...body },
    url: `/api/agents/${agentId}/local-inference/prepare`,
  })
  try {
    await run({ app, f, prepare, prisma, state })
  } finally {
    await app.close()
    await cleanup(prisma, f)
    await prisma.$disconnect()
    if (uoa.domain !== undefined) process.env.UOA_DOMAIN = uoa.domain
    if (uoa.config !== undefined) process.env.UOA_CONFIG_URL = uoa.config
  }
}

dbTest('the owner prepares a model on their own computer and Save pins it, with no step on the computer', async () => {
  await withRoutes(async ({ app, f, prepare, prisma }) => {
    const prepared = await prepare(f.agent.id)
    assert.equal(prepared.statusCode, 200, prepared.body)
    assert.equal(prepared.headers['cache-control'], 'no-store')
    const { bindingId } = prepared.json().data as { bindingId: string }
    assert.deepEqual(Object.keys(prepared.json().data), ['bindingId'], 'no challenge or command to hand to a computer')
    const pending = await prisma.agentLocalInferenceBinding.findUniqueOrThrow({ where: { id: bindingId } })
    assert.equal(pending.status, 'pending')
    assert.equal(await prisma.localInferenceChallenge.count({ where: { organizationId: f.organizationId } }), 0)

    const saved = await updateAgentRecord(prisma, f.agent.id, {
      organizationId: f.organizationId, teamId: f.team.id, userId: f.ownerId,
    }, {
      localInferenceBindingId: bindingId, organizationId: f.organizationId,
    })
    assert.deepEqual([saved?.provider, saved?.model, saved?.localInferenceBindingId], ['local/ollama', MODEL, bindingId])
    const active = await prisma.agentLocalInferenceBinding.findUniqueOrThrow({ where: { id: bindingId } })
    assert.equal(active.status, 'active')

    // The machine-side approval routes are gone.
    for (const url of [
      `/api/local-inference/hosts/${f.host.id}/confirm`,
      `/api/agents/${f.agent.id}/local-inference/confirm`,
    ]) {
      const removed = await app.inject({ method: 'POST', payload: { challengeId: randomUUID(), signature: 'x'.repeat(16) }, url })
      assert.equal(removed.statusCode, 404, `${url}: ${removed.body}`)
    }
  })
})

dbTest('nobody but the computer\'s owner can bind it, an organisation admin included', async () => {
  await withRoutes(async ({ f, prepare, prisma, state }) => {
    // An admin who may edit the owner's agent still cannot route it to the owner's computer.
    state.actor = actorFor(f, f.adminId, ['admin'])
    const byAdmin = await prepare(f.agent.id)
    assert.equal(byAdmin.statusCode, 403, byAdmin.body)
    assert.equal(byAdmin.json().error.code, 'OWNER_CUSTODIAN_MISMATCH')

    // Another member cannot put their own agent on somebody else's computer.
    state.actor = actorFor(f, f.otherId, ['member'])
    const foreignHost = await prepare(f.otherAgent.id)
    assert.equal(foreignHost.statusCode, 403, foreignHost.body)
    assert.equal(foreignHost.json().error.code, 'OWNER_CUSTODIAN_MISMATCH')
    assert.equal(await prisma.agentLocalInferenceBinding.count({ where: { organizationId: f.organizationId } }), 0)

    // A binding the owner prepared is theirs to save; the admin's Save of it is refused.
    state.actor = actorFor(f, f.ownerId, ['member'])
    const prepared = await prepare(f.agent.id)
    assert.equal(prepared.statusCode, 200, prepared.body)
    const { bindingId } = prepared.json().data as { bindingId: string }
    await assert.rejects(
      () => updateAgentRecord(prisma, f.agent.id, {
        organizationId: f.organizationId, teamId: f.team.id, userId: f.adminId,
      }, {
        localInferenceBindingId: bindingId, organizationId: f.organizationId,
      }),
      (error: unknown) => error instanceof AgentManagementError
        && error.code === AGENT_MANAGEMENT_ERROR_CODES.LOCAL_BINDING_CONFLICT,
    )
    const agent = await prisma.agent.findUniqueOrThrow({ where: { id: f.agent.id } })
    assert.deepEqual([agent.provider, agent.localInferenceBindingId], [null, null])
  })
})

dbTest('a model the computer does not currently report is refused', async () => {
  await withRoutes(async ({ f, prepare, prisma }) => {
    const unknownModel = await prepare(f.agent.id, { modelName: 'not-installed:latest' })
    assert.equal(unknownModel.statusCode, 403, unknownModel.body)
    assert.equal(unknownModel.json().error.code, 'MODEL_NOT_LOCAL')
    const otherWeights = await prepare(f.agent.id, { manifestDigest: 'd'.repeat(64) })
    assert.equal(otherWeights.json().error.code, 'MODEL_NOT_LOCAL', otherWeights.body)

    // An inventory older than a minute is not proof the model is still there.
    await prisma.localInferenceHost.update({
      where: { id: f.host.id }, data: { inventoryObservedAt: new Date(Date.now() - 120_000) },
    })
    const stale = await prepare(f.agent.id)
    assert.equal(stale.statusCode, 403, stale.body)
    assert.equal(stale.json().error.code, 'MODEL_NOT_LOCAL')
    assert.equal(await prisma.agentLocalInferenceBinding.count({ where: { organizationId: f.organizationId } }), 0)
  })
})
