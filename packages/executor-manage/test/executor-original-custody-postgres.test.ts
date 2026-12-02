import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import test from 'node:test'
import { encryptWithKeyRing, prepareActorHumanAuthority, preparePrivateTicketOwnerGrant,
  toEncryptionKeyRing } from '@nessie/runtime'
import { EXISTING_CODING_SESSION_OWNER_KEY } from '@nessie/schemas'
import { mintPrivateAssignmentGrant, privateAssignmentFixture } from './private-assignment-fixture.js'
import { prepareExecutorPrivateSessionOwner, consumeExecutorPrivateSessionOwner } from '../src/executor-private-session-owner.js'
import { assertExecutorOwnerRenewal, renewExecutorOwnerInTransaction,
  replaceExecutorOwnerProofWithGrant } from '../src/executor-owner-renewal.js'
import { prepareStandingPolicyAuthor } from '../src/executor-standing-policy-binding-checks.js'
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

test('original accepted pairing yields an opaque receipt; serialization and substitution deny; the owner outlives the pairing login', async () => {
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
    // A later sign-in exists before the pairing one goes; minting reads the original's client domain.
    const later = await mintCurrentProof(f, f.ownerId, false)
    await f.raw.uoaAssuranceCredential.delete({ where: { id: owner.originalAssuranceCredentialId } })
    assert.equal(await prepareExecutorPrivateSessionOwner(f.prisma, f.owner, f.executorId), null,
      'a caller whose own sign-in was erased has nothing live to control with')
    const control = await prepareExecutorPrivateSessionOwner(f.prisma, later, f.executorId)
    assert.equal((await consumeExecutorPrivateSessionOwner(f.prisma, later, f.executorId, control))?.generationId,
      owner.generationId, 'the owner keeps control from a later sign-in, in the same generation')
    assert.equal((await f.raw.executorPrivateSessionOwner.findUniqueOrThrow({ where: { executorId: f.executorId } }))
      .originalAssuranceCredentialId, owner.originalAssuranceCredentialId, 'missing custody never erases original evidence')
  } finally { await f.cleanup() }
})

test('any live sign-in of the owner controls; another person, a revoked sign-in, an older epoch or team removal never does', async () => {
  const f = await privateAssignmentFixture()
  try {
    await giveAdmin(f)
    const owner = await f.raw.executorPrivateSessionOwner.findUniqueOrThrow({ where: { executorId: f.executorId } })
    const control = async (actor: Awaited<ReturnType<typeof f.actorFor>>) => {
      const receipt = await prepareExecutorPrivateSessionOwner(f.prisma, actor, f.executorId)
      return (await consumeExecutorPrivateSessionOwner(f.prisma, actor, f.executorId, receipt))?.generationId
    }
    const phone = await mintCurrentProof(f, f.ownerId, false)
    assert.equal(await control(phone), owner.generationId, 'a phone or second browser of the owner controls')
    await f.raw.uoaAssuranceCredential.update({ where: { id: owner.originalAssuranceCredentialId },
      data: { expiresAt: new Date(Date.now() - 1_000) } })
    assert.equal(await control(phone), owner.generationId, 'the pairing sign-in may expire')
    assert.equal(await control(await f.actorFor(f.memberId)), undefined, 'a different person never controls')
    assert.equal(await control(await f.actorFor(f.adminId)), undefined, 'not even a computer admin')
    await f.raw.uoaAssuranceCredential.update({ where: { id: f.proofs.get(f.ownerId)! },
      data: { revokedAt: new Date() } })
    assert.equal(await control(phone), undefined, 'a revoked sign-in loses control')
    const current = await mintCurrentProof(f, f.ownerId, false)
    assert.equal(await control(current), owner.generationId)
    f.setEpoch(f.ownerId, 2)
    assert.equal((await prepareActorHumanAuthority(f.admission, f.sourceFor(f.ownerId), { fresh: true }))
      .decision.status, 'denied', 'a token-epoch bump refuses every older sign-in, so none reaches control')
    f.setEpoch(f.ownerId, 1)
    f.allowed.delete(f.ownerId)
    assert.equal((await prepareActorHumanAuthority(f.admission, f.sourceFor(f.ownerId), { fresh: true }))
      .decision.status, 'denied', 'removal from the team refuses the owner')
    const program = await mintPrivateAssignmentGrant(f, f.ownerId)
    f.allowed.add(f.ownerId)
    const programActor = await prepareActorHumanAuthority(f.admission, { ...f.sourceFor(f.ownerId),
      actionContext: { requestId: randomUUID(), uoaIdentity: program.identity } }, { fresh: true })
    assert.ok(programActor.actorContext, 'a connected program is admitted as its person')
    assert.equal(await control(programActor.actorContext!), undefined,
      'a program grant no computer holds never controls')
  } finally { await f.cleanup() }
})

test('a standing author outlives their saved sign-in through their computer grant and stops when removed', async () => {
  const f = await privateAssignmentFixture()
  try {
    const saved = f.owner.actionContext.uoaIdentity!
    const grant = await mintPrivateAssignmentGrant(f, f.ownerId)
    assert.equal(await f.raw.$transaction(tx => replaceExecutorOwnerProofWithGrant(tx, f.executorId,
      { sessionCustodyId: saved.assuranceCredentialId!, grant: grant.identity })), true)
    await f.raw.uoaAssuranceCredential.update({ where: { id: saved.assuranceCredentialId! },
      data: { expiresAt: new Date(Date.now() - 1_000) } })
    const origin = { userId: f.ownerId, organizationId: f.organizationId, teamId: f.teamId, uoaIdentity: saved }
    const input = { authorOrigin: origin, authorUserId: f.ownerId, organizationId: f.organizationId,
      projectId: f.projectId }
    const deps = { humanAuthorityAdmission: f.admission, ticketInFlow: async () => true,
      canEditBoard: async () => true }
    const author = await prepareStandingPolicyAuthor(f.prisma, input, deps)
    assert.equal(author?.actionContext.uoaIdentity?.assuranceCredentialId, grant.identity.assuranceCredentialId,
      'the computer grant stands in for the expired saved sign-in')
    const owner = await f.raw.executorPrivateSessionOwner.findUniqueOrThrow({ where: { executorId: f.executorId } })
    assert.equal((await consumeExecutorPrivateSessionOwner(f.prisma, author!, f.executorId,
      await prepareExecutorPrivateSessionOwner(f.prisma, author!, f.executorId)))?.generationId, owner.generationId,
    'and the computer\'s own grant controls the computer for ticket work')
    const ticket = await preparePrivateTicketOwnerGrant(f.admission, { origin, ownerUserId: f.ownerId })
    assert.equal(ticket.decision.status, 'allowed', 'ticket owner grants use the same stand-in')
    assert.equal(await prepareStandingPolicyAuthor(f.prisma, { ...input, authorOrigin: { ...origin,
      uoaIdentity: { ...saved, tokenVersion: 3 } } }, deps), null, 'another epoch never stands in')
    f.allowed.delete(f.ownerId)
    assert.equal(await prepareStandingPolicyAuthor(f.prisma, input, deps), null, 'removal from the team stops it')
    f.allowed.add(f.ownerId)
    f.setEpoch(f.ownerId, 2)
    assert.equal(await prepareStandingPolicyAuthor(f.prisma, input, deps), null, 'a token-epoch bump stops it')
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

test('any live sign-in of the owner renews, even after the pairing proof was erased; a program, a revoked sign-in and unknown do not', async () => {
  const f = await privateAssignmentFixture()
  try {
    await f.prisma.$transaction(tx => assertExecutorOwnerRenewal(tx, f.owner, f.executorId))
    const originalId = f.proofs.get(f.ownerId)!
    const related = await mintCurrentProof(f, f.ownerId, true)
    await f.prisma.$transaction(tx => assertExecutorOwnerRenewal(tx, related, f.executorId))
    const unrelated = await mintCurrentProof(f, f.ownerId, false)
    await f.prisma.$transaction(tx => assertExecutorOwnerRenewal(tx, unrelated, f.executorId))
    assert.deepEqual(await f.prisma.$transaction(tx => renewExecutorOwnerInTransaction(tx, unrelated, f.executorId)),
      { ownerProofReplaced: false }, 'a live proof from the current epoch is never replaced')
    await f.raw.uoaAssuranceCredential.delete({ where: { id: originalId } })
    assert.deepEqual(await f.prisma.$transaction(tx => renewExecutorOwnerInTransaction(tx, unrelated, f.executorId)),
      { ownerProofReplaced: true }, 'an erased pairing proof recovers from another sign-in, with no new pairing')
    assert.equal((await f.raw.executor.findUniqueOrThrow({ where: { id: f.executorId } }))
      .pairingUoaIdentity && (await f.raw.executorPrivateSessionOwner.findUniqueOrThrow({
      where: { executorId: f.executorId } })).originalAssuranceCredentialId, originalId,
    'the owner generation keeps its original evidence')
    const program = await mintPrivateAssignmentGrant(f, f.ownerId)
    const programActor = await prepareActorHumanAuthority(f.admission, { ...f.sourceFor(f.ownerId),
      actionContext: { requestId: randomUUID(), uoaIdentity: program.identity } }, { fresh: true })
    await assert.rejects(f.prisma.$transaction(tx => assertExecutorOwnerRenewal(tx, programActor.actorContext!,
      f.executorId)), 'a program grant is never a sign-in')
    const unrelatedId = unrelated.actionContext.uoaIdentity!.assuranceCredentialId!
    await f.raw.uoaAssuranceCredential.update({ where: { id: unrelatedId }, data: { revokedAt: new Date() } })
    await assert.rejects(f.prisma.$transaction(tx => assertExecutorOwnerRenewal(tx, unrelated, f.executorId)))
    const member = await f.actorFor(f.memberId)
    await assert.rejects(f.prisma.$transaction(tx => assertExecutorOwnerRenewal(tx, member, f.executorId)),
      'another person never renews')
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
