import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import test from 'node:test'
import { EXISTING_CODING_SESSION_OWNER_KEY } from '@nessie/schemas'
import { originalCodingFixture } from './original-coding-fixture.js'
import { mintPrivateAssignmentProof } from './private-assignment-fixture.js'
import { canReadExecutorSession, requireHostSession } from '../src/executor-session-access.js'
import { changeExecutorSessionShare } from '../src/executor-session-shares.js'
import { listExecutorHostSessions } from '../src/executor-session-list.js'
import { readExecutorSessionView } from '../src/executor-session-views.js'
import { requestExecutorSessionAction } from '../src/executor-session-actions.js'
import { requestExecutorCodingSessionClose, takeExecutorCodingSessionClosesInTransaction } from '../src/executor-coding-session-closes.js'
import { prepareExecutorPrivateSessionOwner, consumeExecutorPrivateSessionOwner } from '../src/executor-private-session-owner.js'
import { assertExecutorOwnerRenewal, renewExecutorOwnerInTransaction } from '../src/executor-owner-renewal.js'
import { updateExecutorSharing } from '../src/executor-sharing.js'
import { setPrivateAssignment } from '../src/executor-private-assignments.js'
import { getExecutorForUser } from '../src/executor-records.js'

if (!process.env.DATABASE_URL) throw new Error('ORIGINAL_SESSION_PATHS_REQUIRE_ISOLATED_DATABASE')

test('accepted start replay is idempotent and another start cannot retarget its original association', async () => {
  const f = await originalCodingFixture({ maxSessions: 2 })
  try {
    const started = await f.start()
    await f.result(started.commandId, started.sessionId, true)
    const before = await f.raw.executorPrivateSessionAdmission.findUniqueOrThrow({
      where: { commandId: started.commandId },
    })
    const binding = await f.bind(), conflicting = await f.command(binding)
    assert.equal((await f.poll())?.commandId, conflicting)
    await assert.rejects(f.result(conflicting, started.sessionId), /EXECUTOR_SESSION_ADMISSION_CONFLICT/)
    assert.deepEqual(await f.raw.executorPrivateSessionAdmission.findUniqueOrThrow({
      where: { commandId: started.commandId },
    }), before)
    assert.equal(await f.raw.executorPrivateSessionAdmission.count({ where: { executorId: f.executorId } }), 1)
    assert.equal((await f.raw.executorCommand.findUniqueOrThrow({ where: { id: conflicting } })).state, 'started')
  } finally { await f.cleanup() }
})

test('changing a renewed carrier scope fences accepted work without erasing immutable original history', async () => {
  const f = await originalCodingFixture()
  try {
    const started = await f.start(), originalId = f.proofs.get(f.ownerId)!
    const renewed = await mintPrivateAssignmentProof(f, f.ownerId, { sameFamily: true })
    await f.raw.uoaAssuranceCredential.update({ where: { id: originalId },
      data: { expiresAt: new Date(Date.now() - 1_000) } })
    await f.prisma.$transaction(tx => renewExecutorOwnerInTransaction(tx, renewed, f.executorId))
    await f.connect()
    const input = { executorId: f.executorId, sessionId: started.sessionId }
    await readExecutorSessionView(f.prisma, f.encryption, renewed, input)
    const capturedAt = new Date().toISOString()
    await f.report([started.summary], [{ sessionId: started.sessionId, ownerKey: f.ownerKey,
      screen: { ansi: 'Synthetic renewed control', cols: 80, rows: 24, kind: 'terminal', capturedAt },
      conversation: { messages: [], truncated: false, capturedAt, sendMode: 'managed', canInterrupt: true } }])
    await requestExecutorSessionAction(f.prisma, f.encryption, renewed, input,
      { id: randomUUID(), kind: 'interrupt' })
    const before = await f.raw.executor.findUniqueOrThrow({ where: { id: f.executorId } })
    const custodyId = renewed.actionContext.uoaIdentity!.assuranceCredentialId!
    await f.raw.uoaAssuranceCredential.update({ where: { id: custodyId }, data: { tokenVersion: 2 } })
    const after = await f.raw.executor.findUniqueOrThrow({ where: { id: f.executorId } })
    assert.ok(after.authorizationRevision > before.authorizationRevision)
    assert.ok(after.activeConnectionEpoch > before.activeConnectionEpoch)
    assert.equal((await f.raw.executorSessionAction.findFirstOrThrow({ where: input })).state, 'failed')
    assert.equal((await f.raw.executorSessionAction.findFirstOrThrow({ where: input })).payloadCiphertext, null)
    const original = await f.raw.executorPrivateSessionOwner.findUniqueOrThrow({ where: { executorId: f.executorId } })
    assert.equal(original.originalAssuranceCredentialId, originalId)
    assert.equal(original.invalidatedAt, null, 'current custody scope does not relabel immutable historical ownership')
    assert.equal(await f.raw.executorPrivateSessionAdmission.count({ where: input }), 1)
    assert.ok(await f.raw.executorCodingSessionCloseRequest.count({ where: {
      executorId: f.executorId, reason: 'access_revoked', resolvedAt: null,
    } }))
  } finally { await f.cleanup() }
})

test('accepted real start associates exactly one session; the owner reads and controls from A0 or A1, after A0 is erased too', async () => {
  const f = await originalCodingFixture()
  try {
    const started = await f.start(), input = { executorId: f.executorId, sessionId: started.sessionId }
    const association = await f.raw.executorPrivateSessionAdmission.findUniqueOrThrow({
      where: { executorId_sessionId: input } })
    assert.equal(association.commandId, started.commandId)
    assert.equal(association.ownerKey, f.ownerKey)
    assert.equal((await requireHostSession(f.prisma, f.owner, input)).canInteract, true)
    const pairingIdentity = (await f.raw.executor.findUniqueOrThrow({ where: { id: f.executorId } })).pairingUoaIdentity
    const phone = await mintPrivateAssignmentProof(f, f.ownerId, { sameFamily: false })
    assert.equal(await canReadExecutorSession(f.prisma, phone, input), true, 'the realtime final entitlement admits A1')
    assert.deepEqual((await listExecutorHostSessions(f.prisma,
      phone)).data.map(row => row.sessionId), [started.sessionId])
    const view = await readExecutorSessionView(f.prisma, f.encryption, phone, input)
    assert.equal(view.session.sessionId, started.sessionId)
    assert.equal(view.canShare, true)
    assert.equal(view.canInteract, true, 'the owner controls from any live sign-in of their own')
    const read = await prepareExecutorPrivateSessionOwner(f.prisma, phone, f.executorId, 'read')
    assert.ok(read)
    assert.ok(await consumeExecutorPrivateSessionOwner(f.prisma, phone, f.executorId, read, 'read'))
    assert.equal(await consumeExecutorPrivateSessionOwner(f.prisma, phone, f.executorId, read, 'control'), null,
      'a read receipt never becomes a control receipt')
    await f.prisma.$transaction(tx => assertExecutorOwnerRenewal(tx, phone, f.executorId))
    assert.deepEqual((await f.raw.executor.findUniqueOrThrow({
      where: { id: f.executorId } })).pairingUoaIdentity, pairingIdentity, 'checking renewal writes nothing')
    const original = await f.raw.executorPrivateSessionOwner.findUniqueOrThrow({ where: { executorId: f.executorId } })
    await f.raw.uoaAssuranceCredential.update({ where: { id: original.originalAssuranceCredentialId },
      data: { expiresAt: new Date(Date.now() - 1_000) } })
    assert.equal(await canReadExecutorSession(f.prisma, phone, input), true, 'retirement does not erase historical human ownership')
    await f.raw.uoaAssuranceCredential.delete({ where: { id: original.originalAssuranceCredentialId } })
    assert.equal(await canReadExecutorSession(f.prisma, phone, input), true, 'custody GC does not erase accepted session associations')
    const control = await prepareExecutorPrivateSessionOwner(f.prisma, phone, f.executorId, 'control')
    assert.equal((await consumeExecutorPrivateSessionOwner(f.prisma, phone, f.executorId, control))?.generationId,
      original.generationId, 'custody GC of the pairing sign-in does not take control from the owner')
    assert.equal((await f.raw.executorPrivateSessionAdmission.findUniqueOrThrow({
      where: { executorId_sessionId: input } }))
      .generationId, original.generationId)
    const unknown = randomUUID()
    await f.connect()
    await f.report([started.summary, { ...started.summary, sessionId: unknown,
      ownerKey: EXISTING_CODING_SESSION_OWNER_KEY }])
    assert.equal(await canReadExecutorSession(f.prisma, phone, { executorId: f.executorId, sessionId: unknown }), false)
  } finally { await f.cleanup() }
})

test('explicit original-owner read grants are read-only and recipient replacement cannot inherit or revive them', async () => {
  const f = await originalCodingFixture()
  try {
    const started = await f.start(), input = { executorId: f.executorId, sessionId: started.sessionId }
    await changeExecutorSessionShare(f.prisma, f.owner, input, { userId: f.memberId }, await f.people(f.owner))
    const reader = await f.actorFor(f.memberId)
    assert.equal(await canReadExecutorSession(f.prisma, reader, input), true)
    assert.equal((await readExecutorSessionView(f.prisma, f.encryption, reader, input)).canInteract, false)
    await assert.rejects(changeExecutorSessionShare(f.prisma, reader, input, { userId: f.adminId },
      await f.people(reader)))
    await assert.rejects(requestExecutorCodingSessionClose(f.prisma, reader, { ...input, ownerKey: f.ownerKey }))
    await assert.rejects(requestExecutorSessionAction(f.prisma, f.encryption, reader, input,
      { id: randomUUID(), kind: 'interrupt' }))
    const oldSubject = f.subjects.get(f.memberId)!
    const replacement = await mintPrivateAssignmentProof(f, f.memberId,
      { sameFamily: false, subject: `replacement/${f.memberId}` })
    assert.equal(await canReadExecutorSession(f.prisma, replacement, input), false)
    const oldGrant = await f.raw.executorHostSessionShare.findUniqueOrThrow({ where: { executorId_sessionId_userId: {
      ...input, userId: f.memberId,
    } } })
    assert.equal(oldGrant.userUoaSubject, oldSubject)
    assert.ok(oldGrant.invalidatedAt)
    await changeExecutorSessionShare(f.prisma, f.owner, input, { userId: f.memberId }, await f.people(f.owner))
    const newGrant = await f.raw.executorHostSessionShare.findUniqueOrThrow({ where: { executorId_sessionId_userId: {
      ...input, userId: f.memberId,
    } } })
    assert.equal(newGrant.userUoaSubject, f.subjects.get(f.memberId))
    assert.equal(newGrant.invalidatedAt, null, 'the explicit current-recipient grant really committed')
    assert.equal(await canReadExecutorSession(f.prisma, replacement, input), true)
    assert.equal((await readExecutorSessionView(f.prisma, f.encryption, replacement, input)).canInteract, false)
  } finally { await f.cleanup() }
})

test('a real queued A command and a new independently shared B binding remain fenced after successful B Admin regrant', async () => {
  const f = await originalCodingFixture()
  try {
    const started = await f.start(), input = { executorId: f.executorId, sessionId: started.sessionId }
    await setPrivateAssignment(f.prisma, f.owner, { executorId: f.executorId,
      assignment: { principalKind: 'user', userId: f.adminId, role: 'admin' } }, await f.people(f.owner))
    await updateExecutorSharing(f.prisma, f.owner, { executorId: f.executorId, teamId: f.teamId,
      change: { kind: 'team', enabled: true } }, await f.people(f.owner))
    await f.connect()
    const pendingBinding = await f.bind(), pending = await f.command(pendingBinding, f.owner, 'session_list')
    const b = await mintPrivateAssignmentProof(f, f.ownerId, { sameFamily: false, subject: `B/${f.ownerId}` })
    const admin = await f.actorFor(f.adminId)
    await setPrivateAssignment(f.prisma, admin, { executorId: f.executorId,
      assignment: { principalKind: 'user', userId: f.ownerId, role: 'admin' } }, await f.people(admin))
    const committed = await f.raw.executorPrivateAssignment.findUniqueOrThrow({ where: { executorId_userId: {
      executorId: f.executorId, userId: f.ownerId,
    } } })
    assert.equal(committed.userUoaSubject, f.subjects.get(f.ownerId))
    assert.equal(committed.invalidatedAt, null)
    assert.ok(await getExecutorForUser(f.prisma, b, f.executorId))
    assert.equal(await canReadExecutorSession(f.prisma, b, input), false)
    await f.connect()
    assert.equal(await f.poll(), null, 'the command is actually polled after withdrawal, not removed as setup')
    assert.equal((await f.raw.executorCommand.findUniqueOrThrow({ where: { id: pending } })).state, 'result_acknowledged')
    const newBinding = await f.bind(b)
    const bound = await f.raw.executorBinding.findUniqueOrThrow({ where: { id: newBinding.bindingId } })
    assert.equal(bound.originalOwnerGeneration, null)
    assert.equal(bound.codingSessionOwnerKey, null)
    await assert.rejects(f.command(newBinding, b, 'session_list'))
    const closes = await f.prisma.$transaction(tx => takeExecutorCodingSessionClosesInTransaction(tx,
      { executorId: f.executorId, now: new Date() }))
    assert.ok(closes.some(close => close.ownerKey === f.ownerKey), 'system withdrawal survives loss of human membership')
    assert.equal(await f.raw.organizationMember.count({ where: { organizationId: f.organizationId } }), 0)
    assert.equal(await f.raw.teamMember.count({ where: { teamId: f.teamId } }), 0)
  } finally { await f.cleanup() }
})

test('the last native writer is released by a signed empty full inventory', async () => {
  const f = await originalCodingFixture()
  const task = await f.raw.task.create({ data: { organizationId: f.organizationId, projectId: f.projectId } })
  try {
    const started = await f.start()
    const where = { id: started.commandId }
    await f.raw.devTicketWriter.create({ data: { ...where, taskId: task.id, workId: randomUUID(),
      organizationId: f.organizationId, teamId: f.teamId, projectId: f.projectId, agentId: f.agentId,
      generation: 0, assignmentRevision: 0, source: 'native', machineId: f.executorId,
      sessionId: started.sessionId, requestKey: randomUUID(), intent: {} } })
    // The previous Computer report predates the reservation. Only a later
    // server observation of closure can serve as the release fence.
    await f.raw.executorHostSession.update({ where: { executorId_sessionId: {
      executorId: f.executorId, sessionId: started.sessionId } },
      data: { reportedAt: new Date(Date.now() - 86_400_000) } })
    await f.report([])
    assert.ok((await f.raw.devTicketWriter.findUniqueOrThrow({ where })).releasedAt)
  } finally {
    await f.raw.task.delete({ where: { id: task.id } })
    await f.cleanup()
  }
})
