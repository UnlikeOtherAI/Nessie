import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import test from 'node:test'
import {
  canReadExecutorStatus, getExecutorForManagement, getExecutorForUser, listExecutorHostSessions,
  listExecutorIndex, listExecutorsForProject, listVisibleExecutors, readExecutorSessionView,
  resolveExecutorAvailabilityCandidates, updateExecutorSharing,
} from '../src/index.js'
import { leaseTestPrisma, LOCAL_APPS, seedLeaseWorld } from './lease-fixture.js'

const dbTest = process.env.DATABASE_URL ? test : test.skip

dbTest('ownership, sharing, counts, sessions and availability stay inside the selected team', async () => {
  const prisma = leaseTestPrisma()
  const world = await seedLeaseWorld(prisma, { scope: 'private' })
  const teamA = world.adminContext.tenant.teamId!
  const externalA = `uoa-${randomUUID()}`
  const externalB = `uoa-${randomUUID()}`
  const projectB = await prisma.project.create({ data: { organizationId: world.organizationId, name: 'Sibling project' } })
  const teamB = await prisma.team.create({ data: { projectId: projectB.id, name: 'Sibling team', externalTeamId: externalB } })
  const siblingId = randomUUID()
  const unplacedId = randomUUID()
  try {
    await prisma.team.update({ where: { id: teamA }, data: { externalTeamId: externalA } })
    await prisma.project.update({ where: { id: projectB.id }, data: { teamId: teamB.id } })
    await prisma.teamMember.createMany({ data: [teamA, teamB.id].flatMap((teamId) =>
      [world.adminId, world.holderId, world.memberId].map((userId) => ({ teamId, userId, role: 'admin' as const }))) })
    await prisma.executor.update({ where: { id: world.executorId }, data: { pairingTeamId: externalA } })
    await prisma.executor.createMany({ data: [
      { id: siblingId, organizationId: world.organizationId, pairingOwnerUserId: world.adminId,
        pairingTeamId: externalB, scopeKind: 'private', label: 'Sibling computer', status: 'online', lastSeenAt: new Date() },
      { id: unplacedId, organizationId: world.organizationId, pairingOwnerUserId: world.adminId,
        scopeKind: 'private', label: 'Unplaced computer' },
    ] })
    await prisma.executorPrivateAssignment.createMany({ data: [siblingId, unplacedId].flatMap((executorId) => [
      { executorId, principalKind: 'user' as const, userId: world.adminId, role: 'admin' as const },
      { executorId, principalKind: 'user' as const, userId: world.holderId, role: 'use' as const },
      { executorId, principalKind: 'agent' as const, agentId: world.agentId, role: 'use' as const },
    ]) })
    const descriptor = await prisma.executorCapabilityRevision.findFirstOrThrow({
      where: { executorId: world.executorId },
    })
    await prisma.executorCapabilityRevision.create({ data: {
      executorId: siblingId, revision: 1, descriptor: descriptor.descriptor!, signature: descriptor.signature,
      localPolicyDigest: descriptor.localPolicyDigest, reviewStatus: 'active',
    } })
    await prisma.executorAgentOperationGrant.createMany({ data: LOCAL_APPS.map((operationKey) => ({
      executorId: siblingId, agentId: world.agentId, operationKey, state: 'allowed' as const,
      updatedByUserId: world.adminId, authorizationRevision: 1,
    })) })
    const sessionA = randomUUID()
    const sessionB = randomUUID()
    await prisma.executorHostSession.createMany({ data: [
      { executorId: world.executorId, sessionId: sessionA }, { executorId: siblingId, sessionId: sessionB },
    ].map((entry) => ({ ...entry, ownerKey: 'sha256:' + 'a'.repeat(64), title: 'Owned session',
      agent: 'codex', root: 'work', status: 'working', reportedAt: new Date(),
      requestedUntil: new Date(0) })) })
    const switched = { ...world.adminContext, tenant: { ...world.adminContext.tenant, teamId: teamB.id } }
    const ids = async (actor = world.adminContext) =>
      (await listVisibleExecutors(prisma, actor)).map((entry) => entry.id)
    assert.deepEqual(await ids(), [world.executorId])
    assert.deepEqual(await ids(switched), [siblingId], 'team switch selects the other owned pairing')
    for (const ownership of [undefined, 'mine', 'shared'] as const) {
      const page = await listExecutorIndex(prisma, world.adminContext, { ownership, limit: 1 })
      assert.equal(page.meta.total, ownership === 'shared' ? 0 : 1)
      assert.deepEqual(page.data.map((entry) => entry.id), ownership === 'shared' ? [] : [world.executorId])
    }
    assert.equal(await getExecutorForUser(prisma, world.adminContext, siblingId), null)
    assert.equal(await getExecutorForManagement(prisma, world.adminContext, siblingId), null)
    await assert.rejects(updateExecutorSharing(prisma, world.adminContext, {
      executorId: siblingId, teamId: teamB.id, change: { kind: 'team', enabled: true },
    }), { code: 'EXECUTOR_NOT_FOUND' })
    assert.equal(await canReadExecutorStatus(prisma, { executorId: siblingId,
      organizationId: world.organizationId, userId: world.adminId, teamId: teamA }), false)
    assert.equal(await canReadExecutorStatus(prisma, { executorId: siblingId,
      organizationId: world.organizationId, userId: world.adminId, teamId: teamB.id }), true)
    const sessions = async (actor = world.adminContext) =>
      (await listExecutorHostSessions(prisma, actor)).data.map((entry) => entry.sessionId)
    assert.deepEqual(await sessions(), [sessionA])
    assert.deepEqual(await sessions(switched), [sessionB])
    assert.equal((await listExecutorHostSessions(prisma, world.adminContext, siblingId)).meta.total, 0)
    await assert.rejects(readExecutorSessionView(prisma, 'test-secret', world.adminContext,
      { executorId: siblingId, sessionId: sessionB }), { code: 'EXECUTOR_NOT_FOUND' })
    const available = (actor = world.adminContext) => resolveExecutorAvailabilityCandidates(prisma, actor,
      { agentId: world.agentId, operationKeys: LOCAL_APPS })
    assert.equal((await available()).candidates.length, 1)
    assert.equal((await available(switched)).candidates.length, 1)
    assert.deepEqual(await listExecutorsForProject(prisma, world.adminContext, projectB.id), [])
    const noTeam = { ...world.adminContext, tenant: { organizationId: world.organizationId } }
    assert.deepEqual(await ids(noTeam), [])
    assert.equal((await available(noTeam)).candidates.length, 0)
    assert.equal((await listExecutorHostSessions(prisma, noTeam)).meta.total, 0)
    assert.equal(await getExecutorForUser(prisma, noTeam, world.executorId), null)
    // Explicit legacy placement works; a different pairing reference takes precedence over it.
    await prisma.executorTeamAccess.create({ data: { executorId: siblingId, teamId: teamA, everyone: false } })
    assert.deepEqual(await ids(), [world.executorId])
    await prisma.executor.update({ where: { id: siblingId }, data: { pairingTeamId: null } })
    assert.deepEqual(new Set(await ids()), new Set([world.executorId, siblingId]))
  } finally {
    await prisma.executor.deleteMany({ where: { id: { in: [siblingId, unplacedId] } } })
    await prisma.executorAvailabilityCandidate.deleteMany({ where: { organizationId: world.organizationId } })
    await prisma.project.update({ where: { id: projectB.id }, data: { teamId: null } })
    await prisma.team.delete({ where: { id: teamB.id } })
    await prisma.project.delete({ where: { id: projectB.id } })
    await world.cleanup()
    await prisma.$disconnect()
  }
})
