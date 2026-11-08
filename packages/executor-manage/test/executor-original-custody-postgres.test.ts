import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import test from 'node:test'
import { encryptWithKeyRing, prepareActorHumanAuthority, toEncryptionKeyRing } from '@nessie/runtime'
import { EXISTING_CODING_SESSION_OWNER_KEY } from '@nessie/schemas'
import { privateAssignmentFixture } from './private-assignment-fixture.js'
import { prepareExecutorPrivateSessionOwner, consumeExecutorPrivateSessionOwner } from '../src/executor-private-session-owner.js'
import { assertExecutorOwnerRenewal } from '../src/executor-owner-renewal.js'
import { getExecutorForUser } from '../src/executor-records.js'
import { setPrivateAssignment } from '../src/executor-private-assignments.js'
import { updateExecutorSharing } from '../src/executor-sharing.js'
import { canReadExecutorSession, requireHostSession } from '../src/executor-session-access.js'
import { requestExecutorCodingSessionClose } from '../src/executor-coding-session-closes.js'

if (!process.env.DATABASE_URL) throw new Error('ORIGINAL_CUSTODY_REQUIRES_ISOLATED_DATABASE')
type Fixture = Awaited<ReturnType<typeof privateAssignmentFixture>>

const mintCurrentProof = async (f: Fixture, userId: string, sameFamily: boolean) => {
  const prior = await f.raw.uoaAssuranceCredential.findUniqueOrThrow({ where: { id: f.proofs.get(userId)! } })
  const id = randomUUID()
  await f.raw.uoaAssuranceCredential.create({ data: { id, subject: f.subjects.get(userId)!,
    assuranceId: f.subjects.get(userId)!, organizationId: f.externalOrgId, teamId: f.externalTeamId, tokenVersion: 1,
    familyId: sameFamily ? prior.familyId : randomUUID(), connectionId: sameFamily ? prior.connectionId : randomUUID(),
    clientDomain: prior.clientDomain, expiresAt: new Date(Date.now() + 600_000),
    ...encryptWithKeyRing(toEncryptionKeyRing(f.encryption), 'uoa.assurance', `synthetic-${id}`) } })
  f.proofs.set(userId, id)
  f.allProofs.push(id)
  return f.actorFor(userId)
}
const giveAdmin = async (f: Fixture, target = f.adminId) => setPrivateAssignment(f.prisma, f.owner, {
  executorId: f.executorId, assignment: { principalKind: 'user', userId: target, role: 'admin' },
}, await f.people(f.owner))

test('original accepted pairing yields an opaque receipt; serialization, substitution and missing custody deny', async () => {
  const f = await privateAssignmentFixture()
  try {
    const owner = await f.raw.executorPrivateSessionOwner.findUniqueOrThrow({ where: { executorId: f.executorId } })
    assert.equal(owner.ownerUserId, f.ownerId)
    assert.equal(owner.ownerUoaSubject, f.subjects.get(f.ownerId))
    assert.equal(owner.originalAssuranceCredentialId, f.proofs.get(f.ownerId))
    assert.match(owner.originalCustodyDigest, /^[0-9a-f]{64}$/u)
    const receipt = await prepareExecutorPrivateSessionOwner(f.prisma, f.owner, f.executorId)
    assert.ok(receipt)
    assert.equal((await consumeExecutorPrivateSessionOwner(f.prisma, f.owner, f.executorId, receipt))?.generationId,
      owner.generationId)
    assert.equal(await consumeExecutorPrivateSessionOwner(f.prisma, f.owner, f.executorId,
      JSON.parse(JSON.stringify(receipt))), null)
    assert.equal(await consumeExecutorPrivateSessionOwner(f.prisma, await f.actorFor(f.memberId),
      f.executorId, receipt), null)
    await f.raw.uoaAssuranceCredential.delete({ where: { id: owner.originalAssuranceCredentialId } })
    assert.equal(await prepareExecutorPrivateSessionOwner(f.prisma, f.owner, f.executorId), null)
    assert.equal((await f.raw.executorPrivateSessionOwner.findUniqueOrThrow({ where: { executorId: f.executorId } }))
      .originalAssuranceCredentialId, owner.originalAssuranceCredentialId, 'missing custody never erases original evidence')
  } finally { await f.cleanup() }
})

test('inventory observations never adopt bound managed, external or newly indexed legacy sessions', async () => {
  const f = await privateAssignmentFixture()
  try {
    for (const ownerKey of [EXISTING_CODING_SESSION_OWNER_KEY, `sha256:${'a'.repeat(64)}`]) {
      const sessionId = randomUUID()
      await f.raw.executorHostSession.create({ data: { executorId: f.executorId, sessionId, ownerKey,
        title: 'Unproven native history', root: 'original/root', agent: 'codex', status: 'idle',
        reportedAt: new Date(), requestedUntil: new Date(0) } })
      assert.equal(await canReadExecutorSession(f.prisma, f.owner, { executorId: f.executorId, sessionId }), false)
      await assert.rejects(requireHostSession(f.prisma, f.owner, { executorId: f.executorId, sessionId }))
      assert.equal(await f.raw.executorPrivateSessionAdmission.count({
        where: { executorId: f.executorId, sessionId } }), 0)
      assert.equal((await f.raw.executorHostSession.findUniqueOrThrow({ where: { executorId_sessionId: {
        executorId: f.executorId, sessionId,
      } } })).ownerKey, ownerKey)
    }
  } finally { await f.cleanup() }
})

test('fresh B keeps independent team use and committed Admin regrant without A original custody or Close', async () => {
  const f = await privateAssignmentFixture()
  try {
    await giveAdmin(f)
    await updateExecutorSharing(f.prisma, f.owner, { executorId: f.executorId, teamId: f.teamId,
      change: { kind: 'team', enabled: true } }, await f.people(f.owner))
    const original = await f.raw.executorPrivateSessionOwner.findUniqueOrThrow({ where: { executorId: f.executorId } })
    const subjectB = `replacement/${f.ownerId}`
    f.subjects.set(f.ownerId, subjectB)
    await f.raw.user.update({ where: { id: f.ownerId }, data: { uoaSub: subjectB } })
    const b = await mintCurrentProof(f, f.ownerId, false)
    assert.ok(await getExecutorForUser(f.prisma, b, f.executorId), 'independent computer use remains available')
    const admin = await f.actorFor(f.adminId)
    await setPrivateAssignment(f.prisma, admin, { executorId: f.executorId,
      assignment: { principalKind: 'user', userId: f.ownerId, role: 'admin' } }, await f.people(admin))
    const regrant = await f.raw.executorPrivateAssignment.findUniqueOrThrow({ where: { executorId_userId: {
      executorId: f.executorId, userId: f.ownerId,
    } } })
    assert.equal(regrant.userUoaSubject, subjectB)
    assert.equal(regrant.role, 'admin')
    assert.equal(regrant.invalidatedAt, null, 'the denial must follow a successful computer regrant')
    assert.equal(await prepareExecutorPrivateSessionOwner(f.prisma, b, f.executorId), null)
    await assert.rejects(f.raw.$transaction(tx => assertExecutorOwnerRenewal(tx, b, f.executorId)))
    await assert.rejects(requestExecutorCodingSessionClose(f.prisma, b,
      { executorId: f.executorId, ownerKey: `sha256:${'a'.repeat(64)}`, sessionId: randomUUID() }))
    const retained = await f.raw.executorPrivateSessionOwner.findUniqueOrThrow({ where: { executorId: f.executorId } })
    assert.equal(retained.generationId, original.generationId)
    assert.equal(retained.ownerUoaSubject, original.ownerUoaSubject)
    assert.ok(retained.invalidatedAt)
  } finally { await f.cleanup() }
})

test('same caller original credential or exact live family continuity renews; same-subject unrelated login and unknown do not', async () => {
  const f = await privateAssignmentFixture()
  try {
    await f.prisma.$transaction(tx => assertExecutorOwnerRenewal(tx, f.owner, f.executorId))
    const originalId = f.proofs.get(f.ownerId)!
    const related = await mintCurrentProof(f, f.ownerId, true)
    await f.prisma.$transaction(tx => assertExecutorOwnerRenewal(tx, related, f.executorId))
    const unrelated = await mintCurrentProof(f, f.ownerId, false)
    await assert.rejects(f.prisma.$transaction(tx => assertExecutorOwnerRenewal(tx, unrelated, f.executorId)))
    assert.equal((await f.raw.executor.findUniqueOrThrow({ where: { id: f.executorId } })).pairingUoaIdentity
      && (await f.raw.executorPrivateSessionOwner.findUniqueOrThrow({ where: { executorId: f.executorId } }))
        .originalAssuranceCredentialId, originalId)
    const legacy = await f.raw.executor.create({ data: { organizationId: f.organizationId,
      pairingOwnerUserId: f.ownerId,
      pairingTeamId: f.externalTeamId, pairingUoaIdentity: f.owner.actionContext.uoaIdentity,
      scopeKind: 'private', label: 'Unknown original generation' } })
    await assert.rejects(f.prisma.$transaction(tx => assertExecutorOwnerRenewal(tx, f.owner, legacy.id)))
    assert.equal(await f.raw.executorPrivateSessionOwner.count({ where: { executorId: legacy.id } }), 0)
  } finally { await f.cleanup() }
})

test('BEFORE team deletion permanently invalidates grants and original scope before same-external-id new UUID restoration', async () => {
  const f = await privateAssignmentFixture()
  let replacementId: string | undefined
  try {
    const before = await f.raw.executor.findUniqueOrThrow({ where: { id: f.executorId } })
    await f.raw.team.delete({ where: { id: f.teamId } })
    const invalidated = await f.raw.executorPrivateAssignment.findUniqueOrThrow({ where: { executorId_userId: {
      executorId: f.executorId, userId: f.ownerId,
    } } })
    assert.ok(invalidated.invalidatedAt)
    const replacement = await f.raw.team.create({ data: { projectId: f.projectId,
      externalOrgId: f.externalOrgId, externalTeamId: f.externalTeamId } })
    replacementId = replacement.id
    assert.notEqual(replacement.id, f.teamId)
    const current = await prepareActorHumanAuthority(f.admission, { ...f.sourceFor(f.ownerId),
      tenant: { organizationId: f.organizationId, teamId: replacement.id } }, { fresh: true })
    assert.ok(current.actorContext)
    assert.equal(await prepareExecutorPrivateSessionOwner(f.prisma, current.actorContext, f.executorId), null)
    const after = await f.raw.executor.findUniqueOrThrow({ where: { id: f.executorId } })
    assert.ok(after.authorizationRevision > before.authorizationRevision)
    assert.ok(after.activeConnectionEpoch > before.activeConnectionEpoch)
    assert.equal((await f.raw.executorPrivateAssignment.findUniqueOrThrow({ where: { id: invalidated.id } }))
      .invalidatedAt?.getTime(), invalidated.invalidatedAt.getTime())
    assert.equal((await f.raw.executorPrivateSessionOwner.findUniqueOrThrow({ where: { executorId: f.executorId } }))
      .teamId, f.teamId, 'the new reference cannot retarget the original scope')
  } finally {
    if (replacementId) await f.raw.team.deleteMany({ where: { id: replacementId } })
    await f.cleanup()
  }
})
