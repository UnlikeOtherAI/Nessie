import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import test from 'node:test'
import { prepareActorHumanAuthority } from '@nessie/runtime'
import { privateAssignmentFixture } from './private-assignment-fixture.js'
import { setPrivateAssignment, removePrivateAssignment } from '../src/executor-private-assignments.js'
import { prepareExecutorPrivateSessionOwner, consumeExecutorPrivateSessionOwner } from '../src/executor-private-session-owner.js'
import { prepareExecutorAccessChange } from '../src/executor-access-changes.js'

if (!process.env.DATABASE_URL) throw new Error('PRIVATE_REFERENCE_REQUIRES_ISOLATED_DATABASE')

test('concurrent real grant and revoke serialize; explicit regrant commits exact subject without changing original ownership', async () => {
  const f = await privateAssignmentFixture()
  try {
    const assignment = { principalKind: 'user' as const, userId: f.memberId, role: 'use' as const }
    const principal = { principalKind: 'user' as const, userId: f.memberId }
    await setPrivateAssignment(f.prisma, f.owner, { executorId: f.executorId, assignment }, await f.people(f.owner))
    const original = await f.raw.executorPrivateSessionOwner.findUniqueOrThrow({ where: { executorId: f.executorId } })
    const [grantPeople, revokePeople] = await Promise.all([f.people(f.owner), f.people(f.owner)])
    await Promise.all([
      setPrivateAssignment(f.prisma, f.owner, { executorId: f.executorId, assignment }, grantPeople),
      removePrivateAssignment(f.prisma, f.owner, { executorId: f.executorId, principal }, revokePeople),
    ])
    const current = await f.raw.executorPrivateAssignment.findMany({ where: {
      executorId: f.executorId, userId: f.memberId,
    } })
    assert.ok(current.length <= 1)
    for (const row of current) {
      assert.equal(row.userUoaSubject, f.subjects.get(f.memberId))
      assert.equal(row.invalidatedAt, null)
    }
    await removePrivateAssignment(f.prisma, f.owner, { executorId: f.executorId, principal }, await f.people(f.owner))
    assert.equal(await f.raw.executorPrivateAssignment.count({ where: {
      executorId: f.executorId, userId: f.memberId,
    } }), 0)
    await setPrivateAssignment(f.prisma, f.owner, { executorId: f.executorId, assignment }, await f.people(f.owner))
    assert.equal(await f.raw.executorPrivateAssignment.count({ where: {
      executorId: f.executorId, userId: f.memberId, userUoaSubject: f.subjects.get(f.memberId), invalidatedAt: null,
    } }), 1)
    assert.deepEqual(await f.raw.executorPrivateSessionOwner.findUniqueOrThrow({
      where: { executorId: f.executorId },
    }), original)
  } finally { await f.cleanup() }
})

test('real owner consumption holds original team/user references until commit; concurrent deletion permanently fences later grants', async () => {
  const f = await privateAssignmentFixture()
  let replacement: string | undefined
  let release: () => void = () => undefined
  try {
    const receipt = await prepareExecutorPrivateSessionOwner(f.prisma, f.owner, f.executorId, 'read')
    assert.ok(receipt)
    let entered!: () => void
    const locked = new Promise<void>(resolve => { entered = resolve })
    const resume = new Promise<void>(resolve => { release = resolve })
    const reading = f.prisma.$transaction(async tx => {
      assert.ok(await consumeExecutorPrivateSessionOwner(tx, f.owner, f.executorId, receipt, 'read'))
      entered()
      await resume
    })
    await Promise.race([locked, reading.then(() => { throw new Error('Owner consume missed the lock barrier') })])
    await assert.rejects(f.raw.$transaction(tx => tx.$queryRaw`
      SELECT id FROM teams WHERE id = ${f.teamId}::uuid FOR UPDATE NOWAIT`), /lock/u)
    await assert.rejects(f.raw.$transaction(tx => tx.$queryRaw`
      SELECT id FROM users WHERE id = ${f.ownerId}::uuid FOR UPDATE NOWAIT`), /lock/u)
    await assert.rejects(f.raw.$transaction(async tx => {
      await tx.$executeRaw`SET LOCAL lock_timeout = '250ms'`
      await tx.team.delete({ where: { id: f.teamId } })
    }), /lock|timeout/iu, 'the real concurrent DELETE reaches and waits on the held team reference')
    release()
    await reading
    await f.raw.team.delete({ where: { id: f.teamId } })
    const grant = await f.raw.executorPrivateAssignment.findUniqueOrThrow({ where: { executorId_userId: {
      executorId: f.executorId, userId: f.ownerId,
    } } })
    assert.ok(grant.invalidatedAt)
    const recreated = await f.raw.team.create({ data: { projectId: f.projectId,
      externalOrgId: f.externalOrgId, externalTeamId: f.externalTeamId } })
    replacement = recreated.id
    const actor = await prepareActorHumanAuthority(f.admission, { ...f.sourceFor(f.ownerId),
      tenant: { organizationId: f.organizationId, teamId: recreated.id } }, { fresh: true })
    assert.ok(actor.actorContext)
    assert.equal(await prepareExecutorPrivateSessionOwner(f.prisma, actor.actorContext, f.executorId, 'read'), null)
    assert.equal((await f.raw.executorPrivateAssignment.findUniqueOrThrow({ where: { id: grant.id } }))
      .invalidatedAt?.getTime(), grant.invalidatedAt.getTime())
  } finally {
    release()
    if (replacement) await f.raw.team.deleteMany({ where: { id: replacement } })
    await f.cleanup()
  }
})

test('null-team placement executor_id moves invalidate the OLD computer and restoration never revives its UUID grant', async () => {
  const f = await privateAssignmentFixture()
  try {
    const first = await f.raw.executor.create({ data: { organizationId: f.organizationId, scopeKind: 'private',
      pairingOwnerUserId: f.ownerId, pairingTeamId: null, label: 'Legacy placed connection' } })
    const second = await f.raw.executor.create({ data: { organizationId: f.organizationId, scopeKind: 'private',
      pairingOwnerUserId: f.ownerId, pairingTeamId: null, label: 'Other legacy placed connection' } })
    await assert.rejects(f.raw.executorPrivateAssignment.create({ data: { executorId: first.id,
      principalKind: 'user', userId: f.ownerId, userUoaSubject: f.subjects.get(f.ownerId), role: 'admin' } }),
    /requires a bound team/u, 'an INSERT cannot start from an active unplaced grant in the supported schema')
    await f.raw.executorTeamAccess.create({ data: { executorId: first.id, teamId: f.teamId, everyone: false } })
    const grant = await f.raw.executorPrivateAssignment.create({ data: { executorId: first.id,
      principalKind: 'user', userId: f.ownerId, userUoaSubject: f.subjects.get(f.ownerId), role: 'admin' } })
    const prepared = await prepareExecutorAccessChange(f.prisma, f.owner, { executorId: first.id,
      change: { kind: 'private_assignment', action: 'set',
        assignment: { principalKind: 'user', userId: f.memberId, role: 'use' } } }, await f.people(f.owner))
    await f.raw.executorTeamAccess.update({ where: { executorId: first.id }, data: { executorId: second.id } })
    assert.ok((await f.raw.executorPrivateAssignment.findUniqueOrThrow({ where: { id: grant.id } })).invalidatedAt)
    assert.equal((await f.raw.executorContinuation.findUniqueOrThrow({ where: { id: prepared.accessChangeId } }))
      .status, 'rejected', 'OLD placement loses its prepared authority along with the active grant')
    await f.raw.executorTeamAccess.update({ where: { executorId: second.id }, data: { executorId: first.id } })
    assert.ok((await f.raw.executorPrivateAssignment.findUniqueOrThrow({ where: { id: grant.id } })).invalidatedAt)
    await f.raw.executorTeamAccess.delete({ where: { executorId: first.id } })
    await f.raw.executorTeamAccess.create({ data: { executorId: first.id, teamId: f.teamId, everyone: false } })
    assert.ok((await f.raw.executorPrivateAssignment.findUniqueOrThrow({ where: { id: grant.id } })).invalidatedAt)
    assert.equal((await f.raw.executorContinuation.findUniqueOrThrow({ where: { id: prepared.accessChangeId } }))
      .status, 'rejected')
  } finally { await f.cleanup() }
})

test('project move/delete cascades preserve original owner tombstones and cannot retarget their team generation', async () => {
  const f = await privateAssignmentFixture()
  const foreign = await f.raw.organization.create({ data: { externalOrgId: randomUUID() } })
  try {
    const original = await f.raw.executorPrivateSessionOwner.findUniqueOrThrow({ where: { executorId: f.executorId } })
    await f.raw.project.update({ where: { id: f.projectId }, data: { organizationId: foreign.id } })
    await f.raw.project.update({ where: { id: f.projectId }, data: { organizationId: f.organizationId } })
    const moved = await f.raw.executorPrivateSessionOwner.findUniqueOrThrow({ where: { executorId: f.executorId } })
    assert.ok(moved.invalidatedAt)
    assert.equal(moved.organizationId, original.organizationId)
    await f.raw.project.delete({ where: { id: f.projectId } })
    const deleted = await f.raw.executorPrivateSessionOwner.findUniqueOrThrow({ where: { executorId: f.executorId } })
    assert.equal(deleted.generationId, original.generationId)
    assert.equal(deleted.teamId, original.teamId)
    assert.equal(deleted.ownerUserId, original.ownerUserId)
    assert.equal(deleted.originalAssuranceCredentialId, original.originalAssuranceCredentialId)
    assert.ok(deleted.invalidatedAt)
  } finally {
    await f.raw.organization.deleteMany({ where: { id: foreign.id } })
    await f.cleanup()
  }
})

test('a departed former administrator cannot satisfy last-current-admin continuity, but current management can revoke that old grant', async () => {
  const f = await privateAssignmentFixture()
  try {
    await setPrivateAssignment(f.prisma, f.owner, { executorId: f.executorId,
      assignment: { principalKind: 'user', userId: f.adminId, role: 'admin' } }, await f.people(f.owner))
    f.allowed.delete(f.ownerId)
    const admin = await f.actorFor(f.adminId)
    await assert.rejects(setPrivateAssignment(f.prisma, admin, { executorId: f.executorId,
      assignment: { principalKind: 'user', userId: f.adminId, role: 'use' } }, await f.people(admin)),
    { code: 'EXECUTOR_PRIVATE_FINAL_ADMIN_REQUIRED' })
    await removePrivateAssignment(f.prisma, admin, { executorId: f.executorId,
      principal: { principalKind: 'user', userId: f.ownerId } }, await f.people(admin))
    assert.equal(await f.raw.executorPrivateAssignment.count({ where: { executorId: f.executorId,
      userId: f.ownerId } }), 0)
  } finally { await f.cleanup() }
})
