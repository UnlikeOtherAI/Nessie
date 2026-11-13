import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import test from 'node:test'
import { Prisma } from '@prisma/client'
import { originalCodingFixture } from './original-coding-fixture.js'
import { canReadExecutorSession } from '../src/executor-session-access.js'
import { changeExecutorSessionShare } from '../src/executor-session-shares.js'

const databaseTest = process.env.DATABASE_URL ? test : test.skip

databaseTest('original session SQL permits real starts/shares and rejects provenance replacement', async () => {
  const f = await originalCodingFixture()
  try {
    const started = await f.start(), target = { executorId: f.executorId, sessionId: started.sessionId }
    const original = await f.raw.executorPrivateSessionOwner.findUniqueOrThrow({ where: { executorId: f.executorId } })
    const admission = await f.raw.executorPrivateSessionAdmission.findUniqueOrThrow({
      where: { commandId: started.commandId } })
    assert.equal(admission.generationId, original.generationId)
    await changeExecutorSessionShare(f.prisma, f.owner, target, { userId: f.memberId }, await f.people(f.owner))
    assert.equal(await canReadExecutorSession(f.prisma, await f.actorFor(f.memberId), target), true)
    const shareKey = { executorId_sessionId_userId: { ...target, userId: f.memberId } }
    for (const data of [{ userUoaSubject: 'replacement' }, { grantedByUoaSubject: 'replacement' },
      { originalOwnerGeneration: randomUUID() }, { grantedByUserId: f.adminId }]) {
      await assert.rejects(f.raw.executorHostSessionShare.update({ where: shareKey, data }),
        /exact recipient subjects/u)
    }
    await assert.rejects(f.raw.executorPrivateSessionOwner.update({ where: { executorId: f.executorId },
      data: { generationId: randomUUID() } }), /immutable/u)
    await assert.rejects(f.raw.executorPrivateSessionOwner.delete({ where: { executorId: f.executorId } }),
      /new executor pairing/u)
    await assert.rejects(f.raw.executorPrivateSessionAdmission.update({ where: { commandId: started.commandId },
      data: { evidenceDigest: 'b'.repeat(64) } }), /immutable/u)
    await assert.rejects(f.raw.executorPrivateSessionAdmission.delete({ where: { commandId: started.commandId } }),
      /immutable/u)
    await assert.rejects(f.raw.executorBinding.update({ where: { id: started.binding.bindingId },
      data: { originalOwnerGeneration: null } }), /immutable/u)
    await assert.rejects(f.raw.executorCodingSessionSource.updateMany({ where: { executorId: f.executorId },
      data: { originalOwnerGeneration: null } }), /immutable/u)
    await assert.rejects(f.raw.executorHostSession.update({ where: { executorId_sessionId: target },
      data: { firstObservedAt: null } }), /immutable/u)
    await assert.rejects(f.raw.executorHostSession.update({ where: { executorId_sessionId: target },
      data: { ownerKey: `sha256:${'c'.repeat(64)}` } }), /immutable/u)
    // Source loss and restoration never reactivate the original generation.
    await f.raw.user.update({ where: { id: f.ownerId }, data: { uoaSub: `replacement/${f.ownerId}` } })
    await f.raw.user.update({ where: { id: f.ownerId }, data: { uoaSub: f.subjects.get(f.ownerId)! } })
    const invalidated = await f.raw.executorPrivateSessionOwner.findUniqueOrThrow({
      where: { executorId: f.executorId } })
    assert.ok(invalidated.invalidatedAt)
    assert.equal(invalidated.generationId, original.generationId)
    await assert.rejects(f.raw.executorPrivateSessionOwner.update({ where: { executorId: f.executorId },
      data: { invalidatedAt: null } }), /terminal invalidation/u)
    assert.equal(await canReadExecutorSession(f.prisma, await f.actorFor(f.ownerId), target), false)
    assert.equal(await canReadExecutorSession(f.prisma, await f.actorFor(f.memberId), target), false)
    assert.equal(await f.raw.executorPrivateSessionAdmission.count({ where: target }), 1)
    assert.equal(await f.raw.organizationMember.count({ where: { organizationId: f.organizationId } }), 0)
    assert.equal(await f.raw.teamMember.count({ where: { teamId: f.teamId } }), 0)
  } finally { await f.cleanup() }
})

databaseTest('unknown legacy observations cannot become accepted starts or view/action authority', async () => {
  const f = await originalCodingFixture()
  const localOrganizationId = randomUUID()
  try {
    // An existing local grant crossing into a bound tenant stays unknown. No
    // trigger is disabled and no legacy provenance is supplied by the fixture.
    await f.raw.organization.create({ data: { id: localOrganizationId } })
    const legacy = await f.raw.executor.create({ data: { organizationId: localOrganizationId,
      pairingOwnerUserId: f.ownerId, scopeKind: 'private', label: 'Legacy unknown pairing' } })
    const legacyTarget = { executorId: legacy.id, sessionId: randomUUID() }
    await f.raw.executorHostSession.create({ data: { ...legacyTarget, ownerKey: f.ownerKey,
      title: 'Legacy unknown share', agent: 'codex', root: 'original/root', status: 'idle',
      reportedAt: new Date(0), requestedUntil: new Date(0) } })
    await f.raw.executorHostSessionShare.create({ data: { ...legacyTarget, userId: f.memberId } })
    await f.raw.executor.update({ where: { id: legacy.id }, data: { organizationId: f.organizationId,
      pairingTeamId: f.externalTeamId } })
    const legacyShare = await f.raw.executorHostSessionShare.findUniqueOrThrow({ where: {
      executorId_sessionId_userId: { ...legacyTarget, userId: f.memberId } } })
    assert.equal(legacyShare.userUoaSubject, null)
    assert.equal(legacyShare.grantedByUoaSubject, null)
    assert.equal(legacyShare.originalOwnerGeneration, null)
    assert.equal(await canReadExecutorSession(f.prisma, await f.actorFor(f.memberId), legacyTarget), false)
    assert.equal(await f.raw.executorPrivateSessionOwner.count({ where: { executorId: legacy.id } }), 0)
    const target = { executorId: f.executorId, sessionId: randomUUID() }
    await f.raw.executorHostSession.create({ data: { ...target, ownerKey: f.ownerKey,
      title: 'Unknown historical session', agent: 'codex', root: 'original/root', status: 'idle',
      reportedAt: new Date(0), requestedUntil: new Date(0) } })
    const original = await f.raw.executorHostSession.findUniqueOrThrow({ where: { executorId_sessionId: target } })
    assert.equal(original.firstObservedAt, null)
    assert.equal(original.viewOrigin, null)
    assert.equal(original.viewAuthority, null)
    const binding = await f.bind(), commandId = await f.command(binding)
    assert.equal((await f.poll())?.commandId, commandId)
    await f.result(commandId, target.sessionId)
    assert.equal(await f.raw.executorPrivateSessionAdmission.count({ where: target }), 0)
    assert.equal(await canReadExecutorSession(f.prisma, f.owner, target), false)
    await assert.rejects(f.raw.executorHostSession.update({ where: { executorId_sessionId: target },
      data: { firstObservedAt: new Date() } }), /immutable/u)
    await assert.rejects(f.raw.executorHostSessionShare.create({ data: { ...target, userId: f.memberId } }),
      /exact recipient subjects/u)
    // Session action authority is captured at insertion, even if a legacy row has none.
    const actionId = randomUUID()
    await f.raw.executorSessionAction.create({ data: { id: actionId, ...target, userId: f.ownerId,
      organizationId: f.organizationId, teamId: f.teamId, origin: {}, kind: 'interrupt',
      fingerprint: 'fixture-legacy-unknown', expiresAt: new Date(0) } })
    await assert.rejects(f.raw.executorSessionAction.update({ where: { id: actionId },
      data: { sessionAuthority: { invented: true } } }), /immutable/u)
    await f.raw.executorSessionAction.update({ where: { id: actionId },
      data: { state: 'expired', payloadCiphertext: null } })
    assert.equal((await f.raw.executorSessionAction.findUniqueOrThrow({ where: { id: actionId } }))
      .sessionAuthority, null)
    const preserved = await f.raw.executorHostSession.findUniqueOrThrow({ where: { executorId_sessionId: target } })
    assert.equal(preserved.firstObservedAt, null)
    assert.equal(preserved.title, original.title)
    assert.equal(preserved.ownerKey, original.ownerKey)
    assert.equal(await f.raw.executorHostSession.count({
      where: { ...target, viewAuthority: { equals: Prisma.DbNull } } }), 1)
  } finally {
    await f.raw.executor.deleteMany({ where: { organizationId: localOrganizationId } })
    await f.raw.organization.deleteMany({ where: { id: localOrganizationId } })
    await f.cleanup()
  }
})
