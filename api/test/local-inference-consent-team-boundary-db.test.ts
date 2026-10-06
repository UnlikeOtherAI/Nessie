import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import test from 'node:test'

import Fastify from 'fastify'
import { PrismaClient } from '@prisma/client'
import { parseOrganizationId, parseTeamId, type AuthorizedActionContext } from '@nessie/schemas'

import { registerLocalInferenceConsentRoutes } from '../src/routes/local-inference-consent-routes.js'

/**
 * The team is the data boundary (docs/standards/team-model.md) for preparing
 * a local model for an agent, through the real routes and database. An
 * organisation admin standing in Team B prepares nothing for a Team A agent
 * and reads none of its approvals: each answer is the one an unknown agent
 * gets. Standing in Team A, the same request reaches the binding service,
 * which refuses it only because local models are switched off here.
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
  await prisma.localInferenceChallenge.deleteMany({ where: { organizationId: fixture.organizationId } })
  await prisma.agentLocalInferenceBinding.deleteMany({ where: { organizationId: fixture.organizationId } })
  await prisma.localInferenceHost.deleteMany({ where: { organizationId: fixture.organizationId } })
  await prisma.agent.deleteMany({ where: { organizationId: fixture.organizationId } })
  await prisma.organization.deleteMany({ where: { id: fixture.organizationId } })
  await prisma.user.deleteMany({ where: { id: { in: [fixture.stewardId, fixture.adminId] } } })
}

const adminIn = (fixture: Fixture, teamId: string): AuthorizedActionContext => ({
  actionContext: { requestId: `req-${randomUUID()}`, teamId: parseTeamId(teamId) },
  actor: { actorId: fixture.adminId, actorType: 'user', roles: ['admin'] },
  tenant: { organizationId: parseOrganizationId(fixture.organizationId), teamId: parseTeamId(teamId) },
})

dbTest('an organisation admin standing in another team prepares and reads no local model for a team\'s agent', async () => {
  const prisma = new PrismaClient()
  const fixture = await seed(prisma)
  const app = Fastify({ logger: false })
  const state = { actor: adminIn(fixture, fixture.b.team.id) }
  registerLocalInferenceConsentRoutes(app, {
    prisma,
    requireActorContext: () => state.actor,
    requireUserActor: () => true,
  } as never)
  const prepare = (agentId: string) => app.inject({
    method: 'POST',
    payload: { hostId: fixture.host.id, manifestDigest: 'a'.repeat(64), modelName: 'local-model' },
    url: `/api/agents/${agentId}/local-inference/prepare`,
  })
  const status = (agentId: string) => app.inject({
    method: 'GET',
    url: `/api/agents/${agentId}/local-inference/bindings/${fixture.binding.id}/status`,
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
    assert.equal(await prisma.localInferenceChallenge.count({ where: { organizationId: fixture.organizationId } }), 0)

    const missingStatus = await status(randomUUID())
    assert.equal(missingStatus.statusCode, 404, missingStatus.body)
    const refusedStatus = await status(fixture.agent.id)
    assert.equal(refusedStatus.statusCode, 404, `read from Team B: ${refusedStatus.statusCode} ${refusedStatus.body}`)
    assert.deepEqual(refusedStatus.json(), missingStatus.json())

    // In the agent's own team the same admin reaches the binding service, which
    // refuses only because local models are not switched on for this work.
    state.actor = adminIn(fixture, fixture.a.team.id)
    const prepared = await prepare(fixture.agent.id)
    assert.equal(prepared.statusCode, 403, prepared.body)
    assert.equal(prepared.json().error.code, 'POLICY_DENIED')
    const read = await status(fixture.agent.id)
    assert.equal(read.statusCode, 200, read.body)
    assert.deepEqual(read.json().data, { bindingId: fixture.binding.id, status: 'pending' })
  } finally {
    await app.close()
    await cleanup(prisma, fixture)
    await prisma.$disconnect()
  }
})
