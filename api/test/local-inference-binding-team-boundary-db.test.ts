import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import test from 'node:test'

import Fastify from 'fastify'
import { PrismaClient } from '@prisma/client'
import { parseOrganizationId, parseTeamId, type AuthorizedActionContext } from '@nessie/schemas'

import { registerLocalInferenceBindingRoutes } from '../src/routes/local-inference-binding-routes.js'
import { registerLocalInferenceResourceRoutes } from '../src/routes/local-inference-resource-routes.js'

/**
 * The team is the data boundary (docs/standards/team-model.md) for preparing
 * a local model for an agent, through the real routes and database. An
 * organisation admin standing in Team B prepares nothing for a Team A agent:
 * the answer is the one an unknown agent gets. Standing in Team A, the same
 * request reaches the binding service, which refuses it because only the
 * computer's owner may choose a model on it.
 */
const dbTest = process.env.DATABASE_URL ? test : test.skip

const seed = async (prisma: PrismaClient) => {
  const organizationId = randomUUID()
  const stewardId = randomUUID()
  const adminId = randomUUID()
  await prisma.organization.create({ data: { id: organizationId, name: `local-consent-boundary-${organizationId}` } })
  await prisma.user.createMany({
    data: [
      { displayName: 'Steward', email: `${stewardId}@test.local`, id: stewardId },
      { displayName: 'Organisation admin', email: `${adminId}@test.local`, id: adminId },
    ],
  })
  await prisma.organizationMember.createMany({
    data: [
      { organizationId, role: 'member', userId: stewardId },
      { organizationId, role: 'admin', userId: adminId },
    ],
  })
  const makeTeam = async (name: string) => {
    const project = await prisma.project.create({ data: { name: `${name} anchor`, organizationId } })
    const team = await prisma.team.create({ data: { name, projectId: project.id } })
    return { project, team }
  }
  const a = await makeTeam('Team A')
  const b = await makeTeam('Team B')
  const agent = await prisma.agent.create({
    data: {
      name: 'Local helper',
      organizationId,
      ownerUserId: stewardId,
      projectId: a.project.id,
      role: 'assistant',
      teamId: a.team.id,
    },
  })
  // The steward's own computer: a local host only ever serves its owner's agent.
  const host = await prisma.localInferenceHost.create({
    data: {
      custodianUserId: stewardId,
      displayLabel: 'steward computer',
      organizationId,
      publicKey: `public-key-${organizationId}`,
      publicKeyFingerprint: `fingerprint-${organizationId}`,
      transport: 'desktop',
    },
  })
  const binding = await prisma.agentLocalInferenceBinding.create({
    data: {
      agentEditRevision: agent.updatedAt,
      agentId: agent.id,
      capabilitySnapshot: { capabilities: ['text'] },
      hostId: host.id,
      manifestDigest: 'a'.repeat(64),
      modelName: 'local-model',
      numCtx: 8192,
      organizationId,
      policyVersion: 1,
      status: 'pending',
    },
  })
  return { a, adminId, agent, b, binding, host, organizationId, stewardId }
}

type Fixture = Awaited<ReturnType<typeof seed>>

const cleanup = async (prisma: PrismaClient, fixture: Fixture) => {
  await prisma.agentLocalInferenceBinding.deleteMany({ where: { organizationId: fixture.organizationId } })
  await prisma.localInferenceHost.deleteMany({ where: { organizationId: fixture.organizationId } })
  await prisma.localInferenceResource.deleteMany({ where: { organizationId: fixture.organizationId } })
  await prisma.executor.deleteMany({ where: { organizationId: fixture.organizationId } })
  await prisma.agent.deleteMany({ where: { organizationId: fixture.organizationId } })
  await prisma.organization.deleteMany({ where: { id: fixture.organizationId } })
  await prisma.user.deleteMany({ where: { id: { in: [fixture.stewardId, fixture.adminId] } } })
}

const adminIn = (fixture: Fixture, teamId: string): AuthorizedActionContext => ({
  actionContext: { requestId: `req-${randomUUID()}`, teamId: parseTeamId(teamId) },
  actor: { actorId: fixture.adminId, actorType: 'user', roles: ['admin'] },
  tenant: { organizationId: parseOrganizationId(fixture.organizationId), teamId: parseTeamId(teamId) },
})

dbTest('the same owner cannot mutate a hidden team host; an admitted host can control its shared physical resource', async t => {
  const prisma = new PrismaClient()
  const f = await seed(prisma)
  const app = Fastify({ logger: false })
  t.after(async () => { await app.close(); await cleanup(prisma, f); await prisma.$disconnect() })
  await prisma.teamMember.createMany({ data: [f.a, f.b].map(({ team }) => ({ teamId: team.id, userId: f.stewardId })) })
  const resource = await prisma.localInferenceResource.create({ data: {
    organizationId: f.organizationId, custodianUserId: f.stewardId, publicKey: randomUUID(),
    publicKeyFingerprint: randomUUID(),
  } })
  const hosts = []
  for (const { team } of [f.a, f.b]) {
    const computer = await prisma.executor.create({ data: { organizationId: f.organizationId,
      scopeKind: 'private', pairingOwnerUserId: f.stewardId, pairingTeamId: team.id, label: 'Paired', status: 'online',
    } })
    hosts.push(await prisma.localInferenceHost.create({ data: { organizationId: f.organizationId,
      custodianUserId: f.stewardId, transport: 'executor', executorId: computer.id, displayLabel: team.name!,
      inferenceResourceId: resource.id, inventory: [{ name: 'local', identitySource: 'owner_configuration',
        manifestDigest: 'a'.repeat(64), capabilities: ['text'], numCtxCap: null, remoteHost: null,
        remoteModel: null, sizeBytes: null, reportedAt: new Date().toISOString() }],
    } }))
  }
  const actor = { ...adminIn(f, f.a.team.id), actor: { actorId: f.stewardId, actorType: 'user' as const } }
  const deps = { prisma, requireActorContext: () => actor, requireUserActor: () => true }
  registerLocalInferenceBindingRoutes(app, deps as never)
  registerLocalInferenceResourceRoutes(app, deps as never)
  const change = (hostId: string, action: string, payload?: object) => app.inject({
    method: action === 'model-context' ? 'PUT' : 'POST',
    url: `/api/local-inference/hosts/${hostId}/${action}`, ...(payload ? { payload } : {}),
  })
  const [visible, hidden] = hosts
  assert.ok(visible && hidden)
  for (const [action, payload] of [['pause', undefined], ['resume', undefined], ['revoke', undefined],
    ['model-context', { modelName: 'local', contextTokens: 8192 }], ['capacity', { capacity: 3 }]] as const) {
    const response = await change(hidden.id, action, payload)
    assert.equal(response.statusCode, 404, response.body)
  }
  assert.deepEqual(await prisma.localInferenceHost.findUnique({ where: { id: hidden.id } }), hidden)
  assert.equal(await prisma.localInferenceModelContext.count({ where: { hostId: hidden.id } }), 0)
  assert.equal((await prisma.localInferenceResource.findUniqueOrThrow({ where: { id: resource.id } })).capacity, 1)
  const context = await change(visible.id, 'model-context', { modelName: 'local', contextTokens: 8192 })
  assert.equal(context.statusCode, 200, context.body)
  assert.equal((await change(visible.id, 'capacity', { capacity: 3 })).statusCode, 200)
  assert.equal((await change(visible.id, 'pause')).statusCode, 200)
  assert.ok((await prisma.localInferenceHost.findUniqueOrThrow({ where: { id: hidden.id } })).pausedAt,
    'pause intentionally fans out to the same physical resource after selected-team admission')
  assert.equal((await change(visible.id, 'resume')).statusCode, 200)
  assert.equal((await prisma.localInferenceHost.findUniqueOrThrow({ where: { id: hidden.id } })).pausedAt, null)
  assert.equal((await change(visible.id, 'revoke')).statusCode, 200)
  assert.equal((await prisma.localInferenceHost.findUniqueOrThrow({ where: { id: hidden.id } })).revokedAt, null)
})

dbTest('an organisation admin standing in another team prepares no local model for a team\'s agent', async () => {
  const prisma = new PrismaClient()
  const fixture = await seed(prisma)
  const app = Fastify({ logger: false })
  const state = { actor: adminIn(fixture, fixture.b.team.id) }
  registerLocalInferenceBindingRoutes(app, {
    prisma,
    requireActorContext: () => state.actor,
    requireUserActor: () => true,
  } as never)
  const prepare = (agentId: string) => app.inject({
    method: 'POST',
    payload: { hostId: fixture.host.id, manifestDigest: 'a'.repeat(64), modelName: 'local-model' },
    url: `/api/agents/${agentId}/local-inference/prepare`,
  })
  try {
    const missingPrepare = await prepare(randomUUID())
    assert.equal(missingPrepare.statusCode, 404, missingPrepare.body)
    const refusedPrepare = await prepare(fixture.agent.id)
    assert.equal(refusedPrepare.statusCode, 404, `prepared from Team B: ${refusedPrepare.statusCode} ${refusedPrepare.body}`)
    assert.deepEqual(refusedPrepare.json(), missingPrepare.json(), 'a sibling team\'s agent answers as an unknown one')
    assert.equal(
      await prisma.agentLocalInferenceBinding.count({ where: { organizationId: fixture.organizationId } }),
      1,
      'no binding was prepared beside the existing one',
    )

    // In the agent's own team the same admin reaches the binding service, which
    // refuses because the computer is the steward's, not the admin's.
    state.actor = adminIn(fixture, fixture.a.team.id)
    const prepared = await prepare(fixture.agent.id)
    assert.equal(prepared.statusCode, 403, prepared.body)
    assert.equal(prepared.json().error.code, 'OWNER_CUSTODIAN_MISMATCH')
  } finally {
    await app.close()
    await cleanup(prisma, fixture)
    await prisma.$disconnect()
  }
})
