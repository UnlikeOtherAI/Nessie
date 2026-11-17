import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import test, { type TestContext } from 'node:test'

import Fastify from 'fastify'
import { PrismaClient } from '@prisma/client'
import { LocalInferenceHostListSchema } from '@nessie/schemas'
import { localInferenceTeamShareAllows } from '@nessie/team-admin'

import { registerLocalInferenceRoutes } from '../src/routes/local-inference.js'
import { projectAgentLocalInferenceAvailability, projectAgentLocalInferenceAvailabilities } from
  '../src/services/local-inference-availability.js'
import type { RouteDeps } from '../src/routes/types.js'

/**
 * A team agent's local model, seen by a teammate: it is theirs to use only
 * while its owner shares the computer with everyone in the selected team
 * (docs/standards/local-ollama-agents.md → "Shared computers").
 */
const dbTest = process.env.DATABASE_URL ? test : test.skip

const seed = async (t: TestContext) => {
  const prisma = new PrismaClient()
  const organizationId = randomUUID()
  const ownerId = randomUUID()
  const teammateId = randomUUID()
  await prisma.organization.create({ data: { id: organizationId, name: `local-team-share-${organizationId}` } })
  await prisma.user.createMany({ data: [
    { displayName: 'Owner', email: `${ownerId}@test.local`, id: ownerId },
    { displayName: 'Teammate', email: `${teammateId}@test.local`, id: teammateId },
  ] })
  await prisma.organizationMember.createMany({ data: [
    { organizationId, role: 'owner', userId: ownerId },
    { organizationId, role: 'member', userId: teammateId },
  ] })
  const makeTeam = async (name: string) => {
    const project = await prisma.project.create({ data: { name: `${name} anchor`, organizationId } })
    return { project, team: await prisma.team.create({ data: { name, projectId: project.id } }) }
  }
  const a = await makeTeam('Team A')
  const b = await makeTeam('Team B')
  const agent = await prisma.agent.create({ data: { name: 'Maxis Research', organizationId, ownerUserId: ownerId,
    projectId: a.project.id, role: 'assistant', teamId: a.team.id, visibility: 'team', provider: 'local/ollama' } })
  const executor = await prisma.executor.create({ data: { organizationId, scopeKind: 'private',
    pairingOwnerUserId: ownerId, pairingTeamId: a.team.id, label: 'Maxis', status: 'online' } })
  const resource = await prisma.localInferenceResource.create({ data: { organizationId, custodianUserId: ownerId,
    publicKey: `resource-${organizationId}`, publicKeyFingerprint: `resource-${organizationId}`, capacity: 1 } })
  const manifestDigest = 'c'.repeat(64)
  const host = await prisma.localInferenceHost.create({ data: { organizationId, custodianUserId: ownerId,
    displayLabel: 'Maxis host', transport: 'executor', executorId: executor.id, inferenceResourceId: resource.id,
    lastSeenAt: new Date(), inventoryObservedAt: new Date(),
    inventory: [{ capabilities: ['text'], manifestDigest, name: 'strata', numCtxCap: 8192,
      remoteHost: null, remoteModel: null, reportedAt: new Date().toISOString(), sizeBytes: 100 }] } })
  const owner = await prisma.user.findUniqueOrThrow({ where: { id: ownerId } })
  const binding = await prisma.agentLocalInferenceBinding.create({ data: { organizationId, agentId: agent.id,
    hostId: host.id, modelName: 'strata', manifestDigest, numCtx: 8192, policyVersion: 0, capabilitySnapshot: {},
    agentEditRevision: agent.updatedAt, status: 'active', preparedEditorUserId: ownerId,
    preparedEditorTokenVersion: owner.tokenVersion } })
  await prisma.agent.update({ where: { id: agent.id }, data: { localInferenceBindingId: binding.id, model: 'strata' } })
  await prisma.scopedSetting.create({ data: { organizationId, scope: 'organization',
    key: 'inference.localAgents.enabled', value: true, updatedByUserId: ownerId } })
  const share = (teamId: string, everyone: boolean) => prisma.executorTeamAccess.upsert({
    where: { executorId: executor.id }, create: { executorId: executor.id, teamId, everyone },
    update: { teamId, everyone } })
  t.after(async () => {
    await prisma.inferenceResourceAdmission.deleteMany({ where: { resourceId: resource.id } })
    await prisma.agent.update({ where: { id: agent.id }, data: { localInferenceBindingId: null } })
    await prisma.agentLocalInferenceBinding.deleteMany({ where: { organizationId } })
    await prisma.localInferenceHost.deleteMany({ where: { organizationId } })
    await prisma.localInferenceResource.deleteMany({ where: { organizationId } })
    await prisma.executor.deleteMany({ where: { organizationId } })
    await prisma.scopedSetting.deleteMany({ where: { organizationId } })
    await prisma.agent.deleteMany({ where: { organizationId } })
    await prisma.organization.deleteMany({ where: { id: organizationId } })
    await prisma.user.deleteMany({ where: { id: { in: [ownerId, teammateId] } } })
    await prisma.$disconnect()
  })
  return { a, agent, b, executor, host, organizationId, ownerId, prisma, resource, share, teammateId }
}

dbTest('only the team switch on the owner\'s own computer shares a team agent\'s local model', async t => {
  const f = await seed(t)
  const allows = (teamId = f.a.team.id) => localInferenceTeamShareAllows(f.prisma, { agentId: f.agent.id,
    hostId: f.host.id, organizationId: f.organizationId, teamId })
  assert.equal(await allows(), false, 'a personal computer is not shared')
  await f.share(f.a.team.id, false)
  assert.equal(await allows(), false, 'a team row without Everyone is a project or person share')
  await f.share(f.a.team.id, true)
  assert.equal(await allows(), true)
  assert.equal(await allows(f.b.team.id), false, 'another team is never reached')
  await f.prisma.agent.update({ where: { id: f.agent.id }, data: { visibility: 'private' } })
  assert.equal(await allows(), false, 'a private agent is its owner\'s alone')
  await f.prisma.agent.update({ where: { id: f.agent.id }, data: { visibility: 'team' } })
  await f.prisma.localInferenceHost.update({ where: { id: f.host.id }, data: { custodianUserId: f.teammateId } })
  assert.equal(await allows(), false, 'the computer must be the agent owner\'s')
  await f.prisma.localInferenceHost.update({ where: { id: f.host.id }, data: { custodianUserId: f.ownerId } })
  await f.prisma.executor.update({ where: { id: f.executor.id }, data: { removedAt: new Date(), status: 'revoked' } })
  assert.equal(await allows(), false, 'a removed computer shares nothing')
})

dbTest('a teammate sees local model sharing without physical contention from another organisation', async t => {
  const f = await seed(t)
  const read = (callerUserId: string, selectedTeamId = f.a.team.id) => projectAgentLocalInferenceAvailability(
    f.prisma, { agentId: f.agent.id, organizationId: f.organizationId, callerUserId, selectedTeamId })
  const page = async (callerUserId: string, selectedTeamId = f.a.team.id) =>
    (await projectAgentLocalInferenceAvailabilities(f.prisma, { agentIds: [f.agent.id],
      organizationId: f.organizationId, callerUserId, selectedTeamId }))[f.agent.id]!
  const owner = await read(f.ownerId)
  assert.equal(owner.availability, 'online', JSON.stringify(owner))
  assert.equal(owner.inference?.sharedWithTeam, false)

  const unshared = await read(f.teammateId)
  assert.deepEqual([unshared.availability, unshared.reason], ['offline', 'not_shared'])
  assert.equal(unshared.inference, undefined, 'an unshared computer is not named to a teammate')
  const unsharedPage = await page(f.teammateId)
  assert.deepEqual([unsharedPage.availability, unsharedPage.reason, unsharedPage.inference],
    [unshared.availability, unshared.reason, unshared.inference])

  await f.share(f.a.team.id, true)
  const shared = await read(f.teammateId)
  assert.deepEqual([shared.availability, shared.reason], ['online', 'ready'])
  assert.equal(shared.inference?.computerLabel, 'Maxis')
  assert.equal(shared.inference?.sharedWithTeam, true)
  const sharedPage = await page(f.teammateId)
  assert.deepEqual([sharedPage.availability, sharedPage.reason, sharedPage.inference],
    [shared.availability, shared.reason, shared.inference])
  assert.equal((await page(f.teammateId, f.b.team.id)).reason, 'not_shared')
  assert.equal((await read(f.teammateId, f.b.team.id)).reason, 'not_shared')

  await f.prisma.inferenceResourceAdmission.create({ data: { resourceId: f.resource.id,
    reservationKey: randomUUID(), state: 'running' } })
  const busy = await read(f.teammateId)
  assert.deepEqual([busy.availability, busy.reason], ['online', 'ready'],
    'physical contention never exposes work belonging to another organisation')

  const app = Fastify()
  registerLocalInferenceRoutes(app, { prisma: f.prisma, config: { mode: 'local' },
    requireActorContext: () => ({ actor: { actorType: 'user', actorId: f.ownerId },
      tenant: { organizationId: f.organizationId, teamId: f.a.team.id }, actionContext: {} }),
    requireUserActor: () => true,
  } as unknown as RouteDeps)
  try {
    const response = await app.inject({ method: 'GET', url: '/api/local-inference/hosts' })
    assert.equal(response.statusCode, 200, response.body)
    const hosts = LocalInferenceHostListSchema.parse(response.json().data).hosts
    assert.equal(hosts.find(host => host.id === f.host.id)?.sharedWithTeam, true)
  } finally {
    await app.close()
  }
})
