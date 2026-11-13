import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import test from 'node:test'
import { prepareExecutorAccessChange, confirmExecutorAccessChange } from '../src/executor-access-changes.js'
import { issueExecutorAccessChangeConfirmationToken } from '../src/executor-review-cards.js'
import { privateAssignmentFixture } from './private-assignment-fixture.js'

if (!process.env.DATABASE_URL) throw new Error('CONTINUATION_REFERENCE_REQUIRES_ISOLATED_DATABASE')
type Fixture = Awaited<ReturnType<typeof privateAssignmentFixture>>
const prepare = async (f: Fixture) => prepareExecutorAccessChange(f.prisma, f.owner, {
  executorId: f.executorId, change: { kind: 'private_assignment', action: 'set',
    assignment: { principalKind: 'user', userId: f.memberId, role: 'use' } },
}, await f.people(f.owner))

test('reference change and restore retires the exact proposal without a read or confirmation in between', async () => {
  for (const reference of ['actor', 'target', 'team', 'project', 'organization'] as const) {
    const f = await privateAssignmentFixture()
    let foreignOrgId: string | undefined
    try {
      const prepared = await prepare(f)
      const original = await f.raw.executorContinuation.findUniqueOrThrow({ where: { id: prepared.accessChangeId } })
      if (reference === 'actor' || reference === 'target') {
        const id = reference === 'actor' ? f.ownerId : f.memberId
        const subject = f.subjects.get(id)!
        await f.raw.user.update({ where: { id }, data: { uoaSub: `changed/${id}` } })
        await f.raw.user.update({ where: { id }, data: { uoaSub: subject } })
      } else if (reference === 'team') {
        await f.raw.team.update({ where: { id: f.teamId }, data: { externalTeamId: randomUUID() } })
        await f.raw.team.update({ where: { id: f.teamId }, data: { externalTeamId: f.externalTeamId } })
      } else if (reference === 'project') {
        foreignOrgId = randomUUID()
        await f.raw.organization.create({ data: { id: foreignOrgId, externalOrgId: randomUUID() } })
        await f.raw.project.update({ where: { id: f.projectId }, data: { organizationId: foreignOrgId } })
        await f.raw.project.update({ where: { id: f.projectId }, data: { organizationId: f.organizationId } })
      } else {
        await f.raw.organization.update({ where: { id: f.organizationId }, data: { externalOrgId: randomUUID() } })
        await f.raw.organization.update({ where: { id: f.organizationId }, data: { externalOrgId: f.externalOrgId } })
      }
      const retired = await f.raw.executorContinuation.findUniqueOrThrow({ where: { id: original.id } })
      assert.equal(retired.status, 'rejected', reference)
      assert.deepEqual(retired.revisions, original.revisions)
      assert.equal(retired.subjectDigest, original.subjectDigest)
      assert.equal(retired.expiresAt.getTime(), original.expiresAt.getTime())
      await assert.rejects(f.raw.executorContinuation.update({ where: { id: original.id },
        data: { status: 'pending' } }), /terminal/u)
      await assert.rejects(confirmExecutorAccessChange(f.prisma, f.owner,
        { ...prepared, freshVerificationSatisfied: true }, undefined, await f.people(f.owner)))
      assert.equal(await f.raw.executorPrivateAssignment.count({ where: {
        executorId: f.executorId, userId: f.memberId } }), 0)
    } finally {
      if (foreignOrgId) await f.raw.organization.deleteMany({ where: { id: foreignOrgId } })
      await f.cleanup()
    }
  }
})

test('team/project deletion invalidates before cascade and same UUID recreation cannot revive the proposal',
  async () => {
  for (const reference of ['team', 'project'] as const) {
    const f = await privateAssignmentFixture()
    try {
      const prepared = await prepare(f)
      const owner = await f.raw.executorPrivateSessionOwner.findUniqueOrThrow({ where: { executorId: f.executorId } })
      if (reference === 'team') await f.raw.team.delete({ where: { id: f.teamId } })
      else await f.raw.project.delete({ where: { id: f.projectId } })
      const retired = await f.raw.executorContinuation.findUniqueOrThrow({ where: { id: prepared.accessChangeId } })
      assert.equal(retired.status, 'rejected')
      const grant = await f.raw.executorPrivateAssignment.findUniqueOrThrow({ where: {
        executorId_userId: { executorId: f.executorId, userId: f.ownerId } } })
      assert.ok(grant.invalidatedAt)
      if (reference === 'project') await f.raw.project.create({ data: { id: f.projectId,
        organizationId: f.organizationId, name: 'Replacement project' } })
      await f.raw.team.create({ data: { id: f.teamId, projectId: f.projectId,
        externalOrgId: f.externalOrgId, externalTeamId: f.externalTeamId } })
      const retained = await f.raw.executorPrivateSessionOwner.findUniqueOrThrow({
        where: { executorId: f.executorId } })
      assert.equal(retained.generationId, owner.generationId)
      assert.equal(retained.teamId, owner.teamId)
      assert.ok(retained.invalidatedAt)
      assert.equal((await f.raw.executorPrivateAssignment.findUniqueOrThrow({ where: { id: grant.id } }))
        .invalidatedAt?.getTime(), grant.invalidatedAt.getTime())
      assert.equal((await f.raw.executorContinuation.findUniqueOrThrow({ where: { id: retired.id } }))
        .status, 'rejected')
    } finally { await f.cleanup() }
  }
})

test('no-op references, pending token rotation and new canonical proposals work; terminal evidence stays exact',
  async () => {
    const f = await privateAssignmentFixture()
    try {
      const retired = await prepare(f)
      const subject = f.subjects.get(f.memberId)!
      await f.raw.user.update({ where: { id: f.memberId }, data: { uoaSub: `changed/${f.memberId}` } })
      await f.raw.user.update({ where: { id: f.memberId }, data: { uoaSub: subject } })
      const prepared = await prepare(f)
      await f.raw.user.update({ where: { id: f.memberId }, data: { uoaSub: subject } })
      await f.raw.team.update({ where: { id: f.teamId }, data: { externalTeamId: f.externalTeamId } })
      const original = await f.raw.executorContinuation.findUniqueOrThrow({ where: { id: prepared.accessChangeId } })
      assert.equal(original.status, 'pending')
      for (const data of [{ revisions: {} }, { subjectDigest: 'replacement' },
        { expiresAt: new Date(original.expiresAt.getTime() + 1_000) }, { actorUserId: f.adminId }]) {
        await assert.rejects(f.raw.executorContinuation.update({ where: { id: original.id }, data }), /immutable/u)
      }
      const token = await f.prisma.$transaction(tx => issueExecutorAccessChangeConfirmationToken(tx, {
        accessChangeId: original.id, actorUserId: f.ownerId, organizationId: f.organizationId,
      }))
      assert.ok(token)
      await confirmExecutorAccessChange(f.prisma, f.owner, { ...prepared, confirmationToken: token,
        freshVerificationSatisfied: true }, undefined, await f.people(f.owner))
      const accepted = await f.raw.executorContinuation.findUniqueOrThrow({ where: { id: original.id } })
      assert.equal(accepted.status, 'consumed')
      await assert.rejects(f.raw.executorContinuation.update({ where: { id: original.id },
        data: { consumedAt: new Date(0) } }), /terminal/u)
      await f.raw.user.update({ where: { id: f.memberId }, data: { uoaSub: `later/${f.memberId}` } })
      assert.deepEqual(await f.raw.executorContinuation.findUniqueOrThrow({ where: { id: original.id } }), accepted)
      assert.equal((await f.raw.executorContinuation.findUniqueOrThrow({ where: { id: retired.accessChangeId } }))
        .status, 'rejected')
    } finally { await f.cleanup() }
  })
