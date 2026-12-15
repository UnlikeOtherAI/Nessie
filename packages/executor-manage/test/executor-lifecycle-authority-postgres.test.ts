import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import test from 'node:test'
import { AuthorizedActionContextSchema } from '@nessie/schemas'
import { prepareExecutorAccessChange, confirmExecutorAccessChange } from '../src/executor-access-changes.js'
import { transitionExecutorLifecycle, transitionExecutorLifecycleInTransaction } from '../src/executor-lifecycle.js'
import { lockExecutorMutation } from '../src/executor-access-mutations.js'
import { getExecutorForUser } from '../src/executor-records.js'
import { privateAssignmentFixture } from './private-assignment-fixture.js'
import { leaseTestPrisma, seedLeaseWorld } from './lease-fixture.js'

if (!process.env.DATABASE_URL) throw new Error('LIFECYCLE_AUTHORITY_REQUIRES_ISOLATED_DATABASE')

test('current UOA owner/admin can confirm revoke/remove without private access or membership mirrors', async () => {
  for (const [role, action] of [['owner', 'revoke'], ['admin', 'remove']] as const) {
    const f = await privateAssignmentFixture()
    try {
      f.roles.set(f.adminId, role)
      const actor = await f.actorFor(f.adminId)
      assert.equal(await getExecutorForUser(f.prisma, actor, f.executorId), null)
      const assignments = await f.raw.executorPrivateAssignment.findMany({ where: { executorId: f.executorId } })
      const before = await f.raw.executor.findUniqueOrThrow({ where: { id: f.executorId } })
      for (const ordinaryAction of ['pause', 'resume', 'drain'] as const) {
        await assert.rejects(prepareExecutorAccessChange(f.prisma, actor, { executorId: f.executorId,
          change: { kind: 'lifecycle', action: ordinaryAction } }))
        await assert.rejects(transitionExecutorLifecycle(f.prisma, actor,
          { executorId: f.executorId, action: ordinaryAction }))
      }
      const prepared = await prepareExecutorAccessChange(f.prisma, actor, { executorId: f.executorId,
        change: { kind: 'lifecycle', action } })
      assert.equal(prepared.requiresFreshVerification, false, 'revocation requires no extra authentication factor')
      await confirmExecutorAccessChange(f.prisma, actor, { ...prepared, freshVerificationSatisfied: false })
      const after = await f.raw.executor.findUniqueOrThrow({ where: { id: f.executorId } })
      assert.equal(after.status, 'revoked')
      assert.equal(Boolean(after.removedAt), action === 'remove')
      assert.equal(after.authorizationRevision, before.authorizationRevision + 1)
      assert.equal(after.activeConnectionEpoch, before.activeConnectionEpoch + 1n)
      assert.equal(after.pairingOwnerUserId, before.pairingOwnerUserId)
      assert.deepEqual(await f.raw.executorPrivateAssignment.findMany({ where: { executorId: f.executorId } }),
        assignments, 'revocation never transfers or grants private access')
      assert.equal(await getExecutorForUser(f.prisma, await f.actorFor(f.adminId), f.executorId), null)
      assert.equal(await f.raw.organizationMember.count({ where: { organizationId: f.organizationId } }), 0)
      assert.equal(await f.raw.teamMember.count({ where: { teamId: f.teamId } }), 0)
    } finally { await f.cleanup() }
  }
})

test('an actual private administrator retains lifecycle control without an organization manager role', async () => {
  const f = await privateAssignmentFixture()
  try {
    f.roles.set(f.ownerId, 'member')
    const actor = await f.actorFor(f.ownerId)
    assert.equal((await getExecutorForUser(f.prisma, actor, f.executorId))?.access.privateAssignment, 'admin')
    const result = await transitionExecutorLifecycle(f.prisma, actor, { executorId: f.executorId, action: 'revoke' })
    assert.equal(result.status, 'revoked')
  } finally { await f.cleanup() }
})

test('fresh demotion, withdrawn team and revoked custody refuse prepared and direct lifecycle writes', async () => {
  const f = await privateAssignmentFixture()
  try {
    const actor = await f.actorFor(f.adminId)
    const input = { executorId: f.executorId, action: 'revoke' as const }
    const prepared = await prepareExecutorAccessChange(f.prisma, actor,
      { executorId: f.executorId, change: { kind: 'lifecycle', action: 'revoke' } })
    const before = await f.raw.executor.findUniqueOrThrow({ where: { id: f.executorId } })
    f.roles.set(f.adminId, 'member')
    await assert.rejects(confirmExecutorAccessChange(f.prisma, actor,
      { ...prepared, freshVerificationSatisfied: false }))
    await assert.rejects(transitionExecutorLifecycle(f.prisma, actor, input))
    f.roles.set(f.adminId, 'admin')
    f.allowed.delete(f.adminId)
    await assert.rejects(confirmExecutorAccessChange(f.prisma, actor,
      { ...prepared, freshVerificationSatisfied: false }))
    await assert.rejects(transitionExecutorLifecycle(f.prisma, actor, input))
    f.allowed.add(f.adminId)
    const current = await f.actorFor(f.adminId)
    await f.raw.uoaAssuranceCredential.update({ where: { id: f.proofs.get(f.adminId)! },
      data: { revokedAt: new Date() } })
    await assert.rejects(f.prisma.$transaction(async tx => {
      await lockExecutorMutation(tx, f.executorId)
      await transitionExecutorLifecycleInTransaction(tx, current, input)
    }))
    await assert.rejects(confirmExecutorAccessChange(f.prisma, current,
      { ...prepared, freshVerificationSatisfied: false }))
    assert.deepEqual(await f.raw.executor.findUniqueOrThrow({ where: { id: f.executorId } }), before)
    assert.equal((await f.raw.executorContinuation.findUniqueOrThrow({
      where: { id: prepared.accessChangeId } })).status, 'pending')
  } finally { await f.cleanup() }
})

test('a genuine selected-team admin cannot revoke another team or organization, nor use a raw actor', async () => {
  const f = await privateAssignmentFixture()
  const projectId = randomUUID(), teamId = randomUUID(), otherExecutorId = randomUUID()
  const foreignOrgId = randomUUID(), foreignExecutorId = randomUUID()
  try {
    await f.raw.project.create({ data: { id: projectId, organizationId: f.organizationId,
      name: 'Other team project' } })
    await f.raw.team.create({ data: { id: teamId, projectId, externalOrgId: f.externalOrgId,
      externalTeamId: randomUUID() } })
    await f.raw.executor.create({ data: { id: otherExecutorId, organizationId: f.organizationId,
      label: 'Other team computer', scopeKind: 'private', pairingTeamId: teamId, pairingOwnerUserId: f.ownerId } })
    await f.raw.organization.create({ data: { id: foreignOrgId, externalOrgId: randomUUID() } })
    await f.raw.executor.create({ data: { id: foreignExecutorId, organizationId: foreignOrgId,
      label: 'Foreign computer', scopeKind: 'organization', pairingOwnerUserId: f.ownerId } })
    const actor = await f.actorFor(f.adminId)
    for (const executorId of [otherExecutorId, foreignExecutorId]) {
      await assert.rejects(prepareExecutorAccessChange(f.prisma, actor,
        { executorId, change: { kind: 'lifecycle', action: 'revoke' } }))
      await assert.rejects(transitionExecutorLifecycle(f.prisma, actor, { executorId, action: 'remove' }))
      assert.equal((await f.raw.executor.findUniqueOrThrow({ where: { id: executorId } })).removedAt, null)
    }
    for (const raw of [f.sourceFor(f.adminId), JSON.parse(JSON.stringify(actor))]) {
      await assert.rejects(transitionExecutorLifecycle(f.prisma, raw,
        { executorId: f.executorId, action: 'revoke' }))
    }
    const localPretender = AuthorizedActionContextSchema.parse({ actor: { actorType: 'user', actorId: f.adminId },
      tenant: { organizationId: f.organizationId, teamId: f.teamId }, actionContext: { requestId: randomUUID() } })
    await assert.rejects(transitionExecutorLifecycle(f.prisma, localPretender,
      { executorId: f.executorId, action: 'revoke' }))
  } finally {
    await f.raw.executor.deleteMany({ where: { id: { in: [otherExecutorId, foreignExecutorId] } } })
    await f.raw.team.deleteMany({ where: { id: teamId } })
    await f.raw.project.deleteMany({ where: { id: projectId } })
    await f.raw.organization.deleteMany({ where: { id: foreignOrgId } })
    await f.cleanup()
  }
})

test('local break-glass uses actual active membership and refuses bound/local substitution', async () => {
  const prisma = leaseTestPrisma()
  const f = await seedLeaseWorld(prisma, { scope: 'private' })
  try {
    const input = { executorId: f.executorId, action: 'revoke' as const }
    await assert.rejects(transitionExecutorLifecycle(prisma, f.memberContext, input))
    const where = { organizationId_userId: { organizationId: f.organizationId, userId: f.memberId } }
    await prisma.organizationMember.update({ where, data: { role: 'admin', deactivatedAt: new Date() } })
    await assert.rejects(transitionExecutorLifecycle(prisma, f.memberContext, input))
    await prisma.organizationMember.update({ where, data: { deactivatedAt: null } })
    await prisma.user.update({ where: { id: f.memberId }, data: { uoaSub: `bound/${f.memberId}` } })
    await assert.rejects(transitionExecutorLifecycle(prisma, f.memberContext, input))
    await prisma.user.update({ where: { id: f.memberId }, data: { uoaSub: null } })
    assert.equal(await getExecutorForUser(prisma, f.memberContext, f.executorId), null)
    const prepared = await prepareExecutorAccessChange(prisma, f.memberContext,
      { executorId: f.executorId, change: { kind: 'lifecycle', action: 'revoke' } })
    await confirmExecutorAccessChange(prisma, f.memberContext, { ...prepared, freshVerificationSatisfied: false })
    assert.equal((await prisma.executor.findUniqueOrThrow({ where: { id: f.executorId } })).status, 'revoked')
    assert.equal(await prisma.executorPrivateAssignment.count({ where: {
      executorId: f.executorId, userId: f.memberId } }), 0)
  } finally { await f.cleanup(); await prisma.$disconnect() }
})
