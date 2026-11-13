import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import test from 'node:test'
import { prepareActorHumanAuthority } from '@nessie/runtime'
import { setExecutorAgentOperationGrant, setExecutorAgentWholeSuiteGrant,
  resolveExecutorWholeSuiteOperationKeys } from '../src/executor-access-mutations.js'
import { prepareExecutorAccessChange, confirmExecutorAccessChange } from '../src/executor-access-changes.js'
import { originalCodingFixture } from './original-coding-fixture.js'
import { leaseTestPrisma, seedLeaseWorld, localAppsDescriptor } from './lease-fixture.js'

if (!process.env.DATABASE_URL) throw new Error('OPERATION_GRANT_REQUIRES_ISOLATED_DATABASE')

test('current UOA produces coding and per-operation grants without membership mirrors', async () => {
  const f = await originalCodingFixture()
  try {
    // Fixture enrollment reviews the coding capability and uses the actual
    // combined private assignment / whole-suite producer that exposed the bug.
    assert.equal(await f.raw.organizationMember.count({ where: { organizationId: f.organizationId } }), 0)
    assert.equal(await f.raw.teamMember.count({ where: { teamId: f.teamId } }), 0)
    const input = { executorId: f.executorId, agentId: f.agentId, operationKey: 'mcp.call' as const }
    const initial = await f.raw.executorAgentOperationGrant.findUniqueOrThrow({
      where: { executorId_agentId_operationKey: input } })
    assert.equal(initial.state, 'allowed')
    assert.equal(initial.updatedByUserId, f.ownerId)
    await setExecutorAgentOperationGrant(f.prisma, await f.actorFor(f.ownerId), { ...input, state: 'denied' })
    await setExecutorAgentOperationGrant(f.prisma, await f.actorFor(f.ownerId), { ...input, state: 'allowed' })
    const allowed = await f.raw.executorAgentOperationGrant.findUniqueOrThrow({
      where: { executorId_agentId_operationKey: input } })
    assert.ok(allowed.authorizationRevision > initial.authorizationRevision)
    assert.equal(allowed.updatedByUserId, f.ownerId)
    const actor = await f.actorFor(f.ownerId)
    const change = await prepareExecutorAccessChange(f.prisma, actor, { executorId: f.executorId,
      change: { kind: 'agent_executor_grant', agentId: f.agentId, state: 'denied' } })
    await confirmExecutorAccessChange(f.prisma, actor, { ...change, freshVerificationSatisfied: true })
    assert.equal(await f.raw.executorAgentOperationGrant.count({ where: {
      executorId: f.executorId, agentId: f.agentId, state: 'allowed' } }), 0)
    await setExecutorAgentWholeSuiteGrant(f.prisma, await f.actorFor(f.ownerId), { ...input, state: 'allowed' })
    assert.equal(await f.raw.organizationMember.count({ where: { organizationId: f.organizationId } }), 0)
    assert.equal(await f.raw.teamMember.count({ where: { teamId: f.teamId } }), 0)
  } finally { await f.cleanup() }
})

test('raw/serialized actors, wrong team, non-private admins and revoked current UOA cannot write grants', async () => {
  const f = await originalCodingFixture()
  try {
    const input = { executorId: f.executorId, agentId: f.agentId, operationKey: 'mcp.call' as const,
      state: 'denied' as const }
    const before = await f.raw.executor.findUniqueOrThrow({ where: { id: f.executorId } })
    for (const actor of [f.sourceFor(f.ownerId), JSON.parse(JSON.stringify(f.owner)),
      await f.actorFor(f.adminId), await f.actorFor(f.memberId)]) {
      await assert.rejects(setExecutorAgentOperationGrant(f.prisma, actor, input))
      await assert.rejects(setExecutorAgentWholeSuiteGrant(f.prisma, actor, input))
    }
    const wrongTeam = f.sourceFor(f.ownerId)
    wrongTeam.tenant.teamId = randomUUID()
    const admission = await prepareActorHumanAuthority(f.admission, wrongTeam, { fresh: true })
    assert.equal(admission.decision.status, 'denied')
    await assert.rejects(setExecutorAgentOperationGrant(f.prisma, wrongTeam, input))
    f.allowed.delete(f.ownerId)
    const withdrawn = await prepareActorHumanAuthority(f.admission, f.sourceFor(f.ownerId), { fresh: true })
    assert.equal(withdrawn.decision.status, 'denied')
    // The public prepare/confirm door refreshes UOA before opening the transaction.
    await assert.rejects(prepareExecutorAccessChange(f.prisma, f.owner, { executorId: f.executorId,
      change: { kind: 'agent_executor_grant', agentId: f.agentId, state: 'denied' } }))
    f.allowed.add(f.ownerId)
    const current = await f.actorFor(f.ownerId)
    const beforeRevoke = await f.raw.executor.findUniqueOrThrow({ where: { id: f.executorId } })
    assert.equal(beforeRevoke.authorizationRevision, before.authorizationRevision)
    assert.equal(beforeRevoke.activeConnectionEpoch, before.activeConnectionEpoch)
    await f.raw.uoaAssuranceCredential.update({ where: { id: f.proofs.get(f.ownerId)! },
      data: { revokedAt: new Date() } })
    const revoked = await f.raw.executor.findUniqueOrThrow({ where: { id: f.executorId } })
    assert.equal(revoked.authorizationRevision, beforeRevoke.authorizationRevision + 1)
    assert.equal(revoked.activeConnectionEpoch, beforeRevoke.activeConnectionEpoch + 1n)
    await assert.rejects(setExecutorAgentOperationGrant(f.prisma, current, input))
    await assert.rejects(setExecutorAgentWholeSuiteGrant(f.prisma, current, input))
    const after = await f.raw.executor.findUniqueOrThrow({ where: { id: f.executorId } })
    assert.equal(after.authorizationRevision, revoked.authorizationRevision)
    assert.equal(after.activeConnectionEpoch, revoked.activeConnectionEpoch)
    assert.equal(await f.raw.executorAgentOperationGrant.count({ where: {
      executorId: f.executorId, state: 'denied' } }), 0)
  } finally { await f.cleanup() }
})

test('whole-suite approval uses the current reviewed capability; revocation clears narrowed-away grants', async () => {
  const f = await originalCodingFixture()
  try {
    const input = { executorId: f.executorId, agentId: f.agentId }
    const descriptor = localAppsDescriptor(2, ['mcp.call'])
    await f.raw.executorCapabilityRevision.create({ data: { executorId: f.executorId, revision: 2,
      descriptor, signature: 'pending-synthetic-fixture', localPolicyDigest: descriptor.localPolicyDigest,
      reviewStatus: 'pending_review' } })
    assert.deepEqual(await f.prisma.$transaction(tx => resolveExecutorWholeSuiteOperationKeys(tx, f.executorId)), [])
    await assert.rejects(setExecutorAgentWholeSuiteGrant(f.prisma, await f.actorFor(f.ownerId),
      { ...input, state: 'allowed' }))
    const actor = await f.actorFor(f.ownerId)
    const review = await prepareExecutorAccessChange(f.prisma, actor, { executorId: f.executorId,
      change: { kind: 'descriptor_review', revision: 2, status: 'active' } })
    await confirmExecutorAccessChange(f.prisma, actor, { ...review, freshVerificationSatisfied: true })
    assert.deepEqual(await f.prisma.$transaction(tx => resolveExecutorWholeSuiteOperationKeys(tx, f.executorId)),
      ['mcp.call'])
    await setExecutorAgentWholeSuiteGrant(f.prisma, await f.actorFor(f.ownerId), { ...input, state: 'denied' })
    assert.equal(await f.raw.executorAgentOperationGrant.count({ where: {
      executorId: f.executorId, agentId: f.agentId, state: 'allowed' } }), 0)
    await setExecutorAgentWholeSuiteGrant(f.prisma, await f.actorFor(f.ownerId), { ...input, state: 'allowed' })
    const rows = await f.raw.executorAgentOperationGrant.findMany({ where: {
      executorId: f.executorId, agentId: f.agentId, state: 'allowed' }, select: { operationKey: true } })
    assert.deepEqual(rows, [{ operationKey: 'mcp.call' }])
  } finally { await f.cleanup() }
})

test('SQL keeps tenant and exact bound audit-reference integrity without local membership authority', async () => {
  const f = await originalCodingFixture()
  const foreignOrgId = randomUUID(), foreignAgentId = randomUUID(), localUserId = randomUUID()
  try {
    await f.raw.organization.create({ data: { id: foreignOrgId } })
    await f.raw.agent.create({ data: { id: foreignAgentId, organizationId: foreignOrgId, name: 'Foreign agent' } })
    await f.raw.user.create({ data: { id: localUserId } })
    const row = await f.raw.executorAgentOperationGrant.findFirstOrThrow({ where: { executorId: f.executorId } })
    await assert.rejects(f.raw.executorAgentOperationGrant.update({ where: { id: row.id },
      data: { agentId: foreignAgentId } }), /agent must belong/u)
    await assert.rejects(f.raw.executorAgentOperationGrant.update({ where: { id: row.id },
      data: { updatedByUserId: localUserId } }), /exact UOA references/u)
    // Roll each malformed-reference probe back: do not restore invalidated original authority.
    for (const subject of ['', ' ', '\t', ' leading', 'trailing ']) {
      await assert.rejects(f.raw.$transaction(async tx => {
        await tx.user.update({ where: { id: localUserId }, data: { uoaSub: subject } })
        await tx.executorAgentOperationGrant.update({ where: { id: row.id },
          data: { updatedByUserId: localUserId } })
      }), /exact UOA references/u)
    }
    for (const externalOrgId of ['', ' ', '\t', ' leading', 'trailing ']) {
      await assert.rejects(f.raw.$transaction(async tx => {
        await tx.organization.update({ where: { id: f.organizationId }, data: { externalOrgId } })
        await tx.executorAgentOperationGrant.update({ where: { id: row.id }, data: { state: 'denied' } })
      }), /exact UOA references/u)
    }
    assert.deepEqual(await f.raw.executorAgentOperationGrant.findUniqueOrThrow({ where: { id: row.id } }), row)
  } finally {
    await f.raw.agent.deleteMany({ where: { id: foreignAgentId } })
    await f.raw.organization.deleteMany({ where: { id: foreignOrgId } })
    await f.raw.user.deleteMany({ where: { id: localUserId } })
    await f.cleanup()
  }
})

test('unbound local grants retain active local membership and reject bound-user mode substitution', async () => {
  const prisma = leaseTestPrisma()
  const f = await seedLeaseWorld(prisma)
  try {
    const input = { executorId: f.executorId, agentId: f.agentId, operationKey: 'mcp.call' as const }
    await setExecutorAgentOperationGrant(prisma, f.adminContext, { ...input, state: 'denied' })
    await setExecutorAgentWholeSuiteGrant(prisma, f.adminContext, { ...input, state: 'allowed' })
    const row = await prisma.executorAgentOperationGrant.findUniqueOrThrow({
      where: { executorId_agentId_operationKey: input } })
    await prisma.organizationMember.delete({ where: {
      organizationId_userId: { organizationId: f.organizationId, userId: f.memberId } } })
    await assert.rejects(prisma.executorAgentOperationGrant.update({ where: { id: row.id },
      data: { updatedByUserId: f.memberId } }), /active organization user/u)
    await prisma.organizationMember.update({ where: {
      organizationId_userId: { organizationId: f.organizationId, userId: f.adminId } },
    data: { deactivatedAt: new Date() } })
    await assert.rejects(setExecutorAgentOperationGrant(prisma, f.adminContext, { ...input, state: 'denied' }))
    await assert.rejects(prisma.executorAgentOperationGrant.update({ where: { id: row.id },
      data: { state: 'denied' } }), /active organization user/u)
    await prisma.user.update({ where: { id: f.holderId }, data: { uoaSub: `bound/${f.holderId}` } })
    await assert.rejects(prisma.executorAgentOperationGrant.update({ where: { id: row.id },
      data: { updatedByUserId: f.holderId } }), /local updater/u)
  } finally { await f.cleanup(); await prisma.$disconnect() }
})
