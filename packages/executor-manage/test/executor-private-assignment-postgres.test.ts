import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import test from 'node:test'
import { PrismaClient } from '@prisma/client'
import { createUoaHumanAdmission, prepareActorHumanAuthority } from '@nessie/runtime'
import { createExecutor, getExecutorForUser } from '../src/executor-records.js'
import { AuthorizedActionContextSchema } from '@nessie/schemas'
import { prepareExecutorAccessChange, confirmExecutorAccessChange } from '../src/executor-access-changes.js'
import { setPrivateAssignment, removePrivateAssignment } from '../src/executor-private-assignments.js'
import { getExecutorSharing, updateExecutorSharing } from '../src/executor-sharing.js'
import { privateAssignmentFixture, assignmentSettings } from './private-assignment-fixture.js'

if (!process.env.DATABASE_URL) throw new Error('PRIVATE_ASSIGNMENT_REQUIRES_ISOLATED_DATABASE')

const grant = (executorId: string, userId: string, role: 'use' | 'admin' = 'use') => ({
  executorId, assignment: { principalKind: 'user' as const, userId, role },
})
const removal = (executorId: string, userId: string) => ({
  executorId, principal: { principalKind: 'user' as const, userId },
})

test('real writer/read/revoke work without bound membership or profile mirrors; org administration grants no private access', async () => {
  const f = await privateAssignmentFixture()
  try {
    assert.equal(await f.raw.organizationMember.count({ where: { organizationId: f.organizationId } }), 0)
    assert.equal(await f.raw.teamMember.count({ where: { teamId: f.teamId } }), 0)
    const admin = await f.actorFor(f.adminId), member = await f.actorFor(f.memberId)
    assert.equal(await getExecutorForUser(f.prisma, admin, f.executorId), null)
    await assert.rejects(setPrivateAssignment(f.prisma, admin, grant(f.executorId, f.memberId), await f.people(admin)))
    await setPrivateAssignment(f.prisma, f.owner, grant(f.executorId, f.adminId, 'admin'), await f.people(f.owner))
    await updateExecutorSharing(f.prisma, admin, { executorId: f.executorId, teamId: f.teamId,
      change: { kind: 'person', userId: f.memberId, role: 'use' } }, await f.people(admin))
    const row = await f.raw.executorPrivateAssignment.findUniqueOrThrow({ where: {
      executorId_userId: { executorId: f.executorId, userId: f.memberId },
    } })
    assert.equal(row.userUoaSubject, f.subjects.get(f.memberId))
    assert.equal(row.invalidatedAt, null)
    assert.equal((await getExecutorForUser(f.prisma, member, f.executorId))?.access.privateAssignment, 'use')
    const view = await getExecutorSharing(f.prisma, admin, f.executorId, f.teamId, await f.people(admin))
    assert.equal(view.people.find(person => person.userId === f.memberId)?.role, 'use')
    assert.equal('uoaSub' in view.availablePeople[0]!, false)
    f.allowed.delete(f.memberId)
    // Explicit withdrawal is authorized by the manager, not by the departed recipient.
    await removePrivateAssignment(f.prisma, admin, removal(f.executorId, f.memberId), await f.people(admin))
    assert.equal(await getExecutorForUser(f.prisma, member, f.executorId), null)
    assert.equal(await f.raw.executorPrivateAssignment.count({ where: { executorId: f.executorId,
      userId: f.memberId } }), 0)
    assert.deepEqual(await f.raw.user.findMany({ where: { id: { in: [f.ownerId, f.adminId, f.memberId] } },
      select: { email: true, displayName: true, avatarUrl: true } }), Array.from({ length: 3 }, () => ({
      email: null, displayName: null, avatarUrl: null,
    })))
  } finally { await f.cleanup() }
})

test('foreign/withdrawn targets, serialized and stale roster carriers, changed actors and invalid binding modes fail closed', async t => {
  const f = await privateAssignmentFixture()
  try {
    await assert.rejects(setPrivateAssignment(f.prisma, f.owner, grant(f.executorId, f.otherId),
      await f.people(f.owner)))
    const roster = await f.people(f.owner)
    await assert.rejects(setPrivateAssignment(f.prisma, f.owner, grant(f.executorId, f.memberId),
      JSON.parse(JSON.stringify(roster))))
    await assert.rejects(setPrivateAssignment(f.prisma, JSON.parse(JSON.stringify(f.owner)),
      grant(f.executorId, f.memberId), roster))
    t.mock.timers.enable({ apis: ['Date'], now: Date.now() + 30_001 })
    await assert.rejects(setPrivateAssignment(f.prisma, f.owner, grant(f.executorId, f.memberId), roster))
    t.mock.timers.reset()
    f.allowed.delete(f.ownerId)
    await assert.rejects(setPrivateAssignment(f.prisma, f.owner, grant(f.executorId, f.memberId),
      await f.people(f.owner)))
    f.allowed.add(f.ownerId)
    await f.raw.uoaAssuranceCredential.update({ where: { id: f.proofs.get(f.ownerId)! },
      data: { revokedAt: new Date() } })
    await assert.rejects(setPrivateAssignment(f.prisma, f.owner, grant(f.executorId, f.memberId), roster))
    await f.raw.uoaAssuranceCredential.update({ where: { id: f.proofs.get(f.ownerId)! }, data: { revokedAt: null } })
    for (const externalOrgId of ['', '   ', '\t', null]) {
      await f.raw.organization.update({ where: { id: f.organizationId }, data: { externalOrgId } })
      await assert.rejects(setPrivateAssignment(f.prisma, f.owner, grant(f.executorId, f.memberId), roster))
    }
  } finally { t.mock.timers.reset(); await f.cleanup() }
})

test('subject/owner/team changes invalidate original grants irreversibly; an explicit current regrant alone clears the fence', async () => {
  const f = await privateAssignmentFixture()
  try {
    await setPrivateAssignment(f.prisma, f.owner, grant(f.executorId, f.memberId), await f.people(f.owner))
    const originalSubject = f.subjects.get(f.memberId)!
    await f.raw.user.update({ where: { id: f.memberId }, data: { uoaSub: `replacement/${f.memberId}` } })
    await f.raw.user.update({ where: { id: f.memberId }, data: { uoaSub: originalSubject } })
    const member = await f.actorFor(f.memberId)
    assert.equal(await getExecutorForUser(f.prisma, member, f.executorId), null)
    const historical = await f.raw.executorPrivateAssignment.findUniqueOrThrow({ where: {
      executorId_userId: { executorId: f.executorId, userId: f.memberId },
    } })
    assert.ok(historical.invalidatedAt)
    assert.equal(historical.userUoaSubject, originalSubject)
    await setPrivateAssignment(f.prisma, f.owner, grant(f.executorId, f.memberId), await f.people(f.owner))
    assert.equal((await getExecutorForUser(f.prisma, member, f.executorId))?.access.privateAssignment, 'use')
    for (const data of [{ pairingOwnerUserId: f.adminId }, { pairingTeamId: randomUUID() }]) {
      await assert.rejects(f.raw.executor.update({ where: { id: f.executorId }, data }), /new executor pairing/u)
      assert.ok(await getExecutorForUser(f.prisma, member, f.executorId), 'refused retargeting never changes valid grants')
    }
  } finally { await f.cleanup() }
})

test('prepared confirmation binds original actor custody and target subject, with current target admission again at confirmation', async () => {
  const f = await privateAssignmentFixture()
  try {
    const prepared = await prepareExecutorAccessChange(f.prisma, f.owner, { executorId: f.executorId,
      change: { kind: 'private_assignment', action: 'set', assignment: grant(f.executorId, f.memberId).assignment },
    }, await f.people(f.owner))
    f.allowed.delete(f.memberId)
    await assert.rejects(confirmExecutorAccessChange(f.prisma, f.owner, { ...prepared,
      freshVerificationSatisfied: true },
      undefined, await f.people(f.owner)))
    f.allowed.add(f.memberId)
    const subject = f.subjects.get(f.memberId)!
    await f.raw.user.update({ where: { id: f.memberId }, data: { uoaSub: `new/${subject}` } })
    f.subjects.set(f.memberId, `new/${subject}`)
    await assert.rejects(confirmExecutorAccessChange(f.prisma, f.owner, { ...prepared,
      freshVerificationSatisfied: true },
      undefined, await f.people(f.owner)))
    f.subjects.set(f.memberId, subject)
    await f.raw.user.update({ where: { id: f.memberId }, data: { uoaSub: subject } })
    await assert.rejects(confirmExecutorAccessChange(f.prisma, f.owner, { ...prepared,
      freshVerificationSatisfied: true },
      undefined, await f.people(f.owner)), /no longer pending/u)
    assert.equal((await f.raw.executorContinuation.findUniqueOrThrow({ where: { id: prepared.accessChangeId } }))
      .status, 'rejected')
    const restored = await prepareExecutorAccessChange(f.prisma, f.owner, { executorId: f.executorId,
      change: { kind: 'private_assignment', action: 'set', assignment: grant(f.executorId, f.memberId).assignment },
    }, await f.people(f.owner))
    await confirmExecutorAccessChange(f.prisma, f.owner, { ...restored, freshVerificationSatisfied: true },
      undefined, await f.people(f.owner))
    assert.equal((await getExecutorForUser(f.prisma, await f.actorFor(f.memberId), f.executorId))?.access.privateAssignment, 'use')
    const next = await prepareExecutorAccessChange(f.prisma, f.owner, { executorId: f.executorId,
      change: { kind: 'private_assignment', action: 'remove', principal: removal(f.executorId, f.memberId).principal },
    }, await f.people(f.owner))
    const changed = f.sourceFor(f.ownerId)
    changed.actionContext.uoaIdentity!.assuranceCredentialId = f.proofs.get(f.adminId)!
    const admission = createUoaHumanAdmission(f.prisma, { settings: assignmentSettings,
      assuranceResolver: f.assuranceResolver, ...f.transport })
    assert.equal((await prepareActorHumanAuthority(admission, changed, { fresh: true })).decision.status, 'denied')
    await assert.rejects(confirmExecutorAccessChange(f.prisma, changed, { ...next, freshVerificationSatisfied: true },
      undefined, await f.people(f.owner)))
  } finally { await f.cleanup() }
})

test('a prepared unassigned target stays rejected after subject change and restore without any intervening consume', async () => {
  const f = await privateAssignmentFixture()
  try {
    const prepared = await prepareExecutorAccessChange(f.prisma, f.owner, { executorId: f.executorId,
      change: { kind: 'private_assignment', action: 'set', assignment: grant(f.executorId, f.memberId).assignment },
    }, await f.people(f.owner))
    assert.equal(await f.raw.executorPrivateAssignment.count({ where: { executorId: f.executorId,
      userId: f.memberId } }), 0)
    const original = f.subjects.get(f.memberId)!
    await f.raw.user.update({ where: { id: f.memberId }, data: { uoaSub: `changed/${f.memberId}` } })
    assert.equal((await f.raw.executorContinuation.findUniqueOrThrow({ where: { id: prepared.accessChangeId } }))
      .status, 'rejected', 'reference mutation itself retires the proposal before any confirmation')
    await f.raw.user.update({ where: { id: f.memberId }, data: { uoaSub: original } })
    await assert.rejects(f.raw.executorContinuation.update({ where: { id: prepared.accessChangeId },
      data: { status: 'pending' } }), /terminal/u)
    await assert.rejects(confirmExecutorAccessChange(f.prisma, f.owner, { ...prepared,
      freshVerificationSatisfied: true },
      undefined, await f.people(f.owner)))
    assert.equal(await f.raw.executorPrivateAssignment.count({ where: { executorId: f.executorId,
      userId: f.memberId } }), 0)
  } finally { await f.cleanup() }
})

test('transaction target locks prevent concurrent subject changes from following the original UUID grant', { timeout: 30_000 }, async () => {
  const f = await privateAssignmentFixture()
  try {
    let entered!: () => void, release!: () => void
    const locked = new Promise<void>(resolve => { entered = resolve })
    const resume = new Promise<void>(resolve => { release = resolve })
    const client = f.prisma.$extends({ query: { executorPrivateAssignment: { upsert: async ({ args, query }) => {
      entered()
      await resume
      return query(args)
    } } } })
    const writing = setPrivateAssignment(client as unknown as typeof f.prisma, f.owner,
      grant(f.executorId, f.memberId), await f.people(f.owner))
    await Promise.race([locked, writing.then(() => { throw new Error('Grant completed before the lock barrier') })])
    await assert.rejects(f.raw.$transaction(tx => tx.$queryRaw`
      SELECT id FROM users WHERE id = ${f.memberId}::uuid FOR UPDATE NOWAIT`), /lock/u)
    const update = f.raw.user.update({ where: { id: f.memberId }, data: { uoaSub: `changed/${f.memberId}` } })
    // Start the competing update before releasing the real grant transaction.
    const changed = update.then(() => undefined)
    release()
    await writing
    await changed
    const row = await f.raw.executorPrivateAssignment.findUniqueOrThrow({ where: {
      executorId_userId: { executorId: f.executorId, userId: f.memberId },
    } })
    assert.equal(row.userUoaSubject, f.subjects.get(f.memberId))
    assert.ok(row.invalidatedAt, 'the later subject update invalidates the committed original grant')
  } finally { await f.cleanup() }
})

test('local unbound assignments and structurally tenant-bound agent grants retain their supported roles', async () => {
  const prisma = new PrismaClient()
  const organizationId = randomUUID(), userId = randomUUID(), memberId = randomUUID(), agentId = randomUUID()
  let teamId: string | undefined, projectId: string | undefined
  try {
    await prisma.organization.create({ data: { id: organizationId, name: 'Unbound assignment fixture' } })
    await prisma.user.createMany({ data: [{ id: userId }, { id: memberId }] })
    await prisma.organizationMember.createMany({ data: [userId, memberId].map(id => ({
      organizationId, userId: id, role: 'member',
    })) })
    const project = await prisma.project.create({ data: { organizationId, name: 'Local project' } })
    projectId = project.id
    const team = await prisma.team.create({ data: { projectId: project.id, name: 'Local team' } })
    teamId = team.id
    await prisma.teamMember.createMany({ data: [userId, memberId].map(id => ({ teamId: team.id, userId: id, role: 'member' })) })
    await prisma.agent.create({ data: { id: agentId, organizationId, name: 'Local product agent' } })
    const actor = AuthorizedActionContextSchema.parse({ actor: { actorType: 'user', actorId: userId },
      tenant: { organizationId, teamId }, actionContext: { requestId: 'local-assignment-test' } })
    const created = await createExecutor(prisma, actor, { label: 'Local computer', scope: { kind: 'private', organizationId },
      privateAssignments: [{ principalKind: 'user', userId, role: 'admin' }],
    })
    const executorId = created.executor.id
    await setPrivateAssignment(prisma, actor, grant(executorId, memberId))
    await setPrivateAssignment(prisma, actor, { executorId, assignment: { principalKind: 'agent', agentId, role: 'use' } })
    assert.equal((await getExecutorForUser(prisma, actor, executorId))?.access.privateAssignment, 'admin')
    const local = await prisma.executorPrivateAssignment.findUniqueOrThrow({
      where: { executorId_userId: { executorId, userId: memberId } } })
    assert.equal(local.userUoaSubject, null)
    assert.equal(local.invalidatedAt, null)
    await assert.rejects(setPrivateAssignment(prisma, actor, grant(executorId, userId, 'use')),
      { code: 'EXECUTOR_PRIVATE_FINAL_ADMIN_REQUIRED' })
    await removePrivateAssignment(prisma, actor, removal(executorId, memberId))
    await assert.rejects(prisma.executorPrivateAssignment.update({
      where: { executorId_agentId: { executorId, agentId } }, data: { role: 'admin' },
    }))
  } finally {
    await prisma.executor.deleteMany({ where: { organizationId } })
    await prisma.agent.deleteMany({ where: { id: agentId } })
    if (teamId) await prisma.team.deleteMany({ where: { id: teamId } })
    if (projectId) await prisma.project.deleteMany({ where: { id: projectId } })
    await prisma.organizationMember.deleteMany({ where: { organizationId } })
    await prisma.organization.deleteMany({ where: { id: organizationId } })
    await prisma.user.deleteMany({ where: { id: { in: [userId, memberId] } } })
    await prisma.$disconnect()
  }
})
