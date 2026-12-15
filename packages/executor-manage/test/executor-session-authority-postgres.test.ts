import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import test from 'node:test'
import { prepareActorHumanAuthority } from '@nessie/runtime'
import { EXISTING_CODING_SESSION_OWNER_KEY, type ExecutorLocalMcpReport } from '@nessie/schemas'
import { canReadExecutorSession, changeExecutorSessionShare, listExecutorHostSessions,
  listExecutorSessionShares, prepareExecutorSharingPeople, readExecutorSessionView,
  requestExecutorSessionAction, readExecutorSessionAction, getExecutorForUser, getExecutorAccessView } from '../src/index.js'
import { setPrivateAssignment } from '../src/executor-private-assignments.js'
import { originalCodingFixture } from './original-coding-fixture.js'
import { mintPrivateAssignmentProof } from './private-assignment-fixture.js'

const databaseTest = process.env.DATABASE_URL ? test : test.skip

databaseTest('bound session grants and canonical metadata use actual original starts and current UOA authority without mirrors', async t => {
  const f = await originalCodingFixture({ maxSessions: 2 })
  const prisma = f.prisma
  try {
    const first = await f.start(), sibling = await f.start(), externalId = randomUUID()
    const sessionId = first.sessionId, input = { executorId: f.executorId, sessionId }
    let owner = await f.actorFor(f.ownerId)
    let member = await f.actorFor(f.memberId)
    let admin = await f.actorFor(f.adminId)
    await setPrivateAssignment(prisma, owner, { executorId: f.executorId,
      assignment: { principalKind: 'user', userId: f.adminId, role: 'admin' } }, await f.people(owner))
    await f.connect()
    const summaries = [first.summary, sibling.summary,
      { ...first.summary, sessionId: externalId, ownerKey: EXISTING_CODING_SESSION_OWNER_KEY }]
    await f.report(summaries)
    const localMcp: ExecutorLocalMcpReport = [{ server: 'coding-sessions', available: true,
      observedAt: new Date().toISOString(), codingSessions: summaries }]
    await f.raw.executor.update({ where: { id: f.executorId }, data: { localMcp } })
    const metadata = async (actor: typeof owner, client = prisma) =>
      (await getExecutorAccessView(client, actor, f.executorId))?.localMcp?.flatMap(entry => entry.codingSessions ?? [])
        .map(session => session.sessionId)
    assert.deepEqual(await metadata(owner), [sessionId, sibling.sessionId], 'unknown external history is never adopted')
    assert.deepEqual(await metadata(admin), [], 'computer Admin confers no retained content')
    assert.equal(await canReadExecutorSession(prisma, owner, input), true)
    assert.equal(await canReadExecutorSession(prisma, admin, input), false)
    assert.equal(await canReadExecutorSession(prisma, member, input), false)
    assert.equal(await canReadExecutorSession(prisma, JSON.parse(JSON.stringify(owner)), input), false)
    await assert.rejects(readExecutorSessionView(prisma, f.encryption, admin, input), /Session not found/u)
    await assert.rejects(prisma.executorHostSessionShare.create({ data: { ...input, userId: f.memberId } }),
      /exact recipient subjects/u, 'new writers cannot create unknown-provenance bound shares')
    const prepared = await f.people(owner)
    await assert.rejects(changeExecutorSessionShare(prisma, owner, input, { email: 'mirror@example.test' }, prepared))
    await assert.rejects(changeExecutorSessionShare(prisma, owner, input, { userId: f.memberId },
      JSON.parse(JSON.stringify(prepared))), { code: 'EXECUTOR_FRESH_VERIFICATION_REQUIRED' })
    const absent = await prepareExecutorSharingPeople(owner, async () => [])
    await assert.rejects(changeExecutorSessionShare(prisma, owner, input, { userId: f.memberId }, absent))
    t.mock.timers.enable({ apis: ['Date'], now: Date.now() + 30_001 })
    await assert.rejects(changeExecutorSessionShare(prisma, owner, input, { userId: f.memberId }, prepared))
    t.mock.timers.reset()
    owner = await f.actorFor(f.ownerId)
    await changeExecutorSessionShare(prisma, owner, input, { userId: f.memberId }, await f.people(owner))
    await readExecutorSessionView(prisma, f.encryption, owner, input)
    const capturedAt = new Date().toISOString()
    await f.report(summaries, [{ sessionId, ownerKey: f.ownerKey,
      screen: { ansi: 'Synthetic shared output', cols: 80, rows: 24, kind: 'terminal', capturedAt },
      conversation: { messages: [], truncated: false, capturedAt, sendMode: 'managed', canInterrupt: true } }])
    member = await f.actorFor(f.memberId)
    const shared = await readExecutorSessionView(prisma, f.encryption, member, input)
    assert.equal(shared.screen?.ansi, 'Synthetic shared output')
    assert.equal(shared.canShare, false)
    assert.equal(shared.canInteract, false)
    assert.deepEqual((await listExecutorHostSessions(prisma, member)).data.map(row => row.sessionId), [sessionId])
    assert.equal(await getExecutorForUser(prisma, member, f.executorId), null)
    assert.equal(await getExecutorAccessView(prisma, member, f.executorId), null)
    assert.equal(await canReadExecutorSession(prisma, member, { ...input, sessionId: sibling.sessionId }), false)
    await assert.rejects(requestExecutorSessionAction(prisma, f.encryption, member, input,
      { id: randomUUID(), kind: 'managed', message: 'Synthetic reader input' }), /Session not found/u)
    owner = await f.actorFor(f.ownerId)
    const actionId = randomUUID()
    assert.equal((await requestExecutorSessionAction(prisma, f.encryption, owner, input,
      { id: actionId, kind: 'managed', message: 'Synthetic owner input' })).state, 'pending')
    assert.equal((await readExecutorSessionAction(prisma, owner, input, actionId)).state, 'pending')
    await assert.rejects(readExecutorSessionAction(prisma, member, input, actionId), /Session not found/u)
    assert.deepEqual(await listExecutorSessionShares(prisma, owner, input), [
      { userId: f.memberId, displayName: null, email: '' },
    ])
    await changeExecutorSessionShare(prisma, owner, input, { userId: f.adminId }, await f.people(owner))
    admin = await f.actorFor(f.adminId)
    assert.deepEqual(await metadata(admin), [sessionId])
    const revokedDuringRead = prisma.$extends({ query: { executor: { findUnique: async ({ args, query }) => {
      const row = await query(args)
      if (args.select?.localMcp) await f.raw.uoaAssuranceCredential.update({
        where: { id: f.proofs.get(f.adminId)! }, data: { revokedAt: new Date() },
      })
      return row
    } } } })
    assert.deepEqual(await metadata(admin, revokedDuringRead as unknown as typeof prisma), [])
    admin = await mintPrivateAssignmentProof(f, f.adminId, { sameFamily: false })
    const revoking = prisma.$extends({ query: { executorHostSessionShare: { findMany: async ({ args, query }) => {
      const rows = await query(args)
      await f.raw.executorHostSessionShare.deleteMany({ where: input })
      return rows
    } } } })
    assert.equal(await canReadExecutorSession(revoking as unknown as typeof prisma, member, input), false)
    owner = await f.actorFor(f.ownerId)
    await changeExecutorSessionShare(prisma, owner, input, { userId: f.adminId }, await f.people(owner))
    assert.deepEqual(await metadata(admin, revoking as unknown as typeof prisma), [])
    await changeExecutorSessionShare(prisma, owner, input, { userId: f.memberId }, await f.people(owner))
    await assert.rejects(changeExecutorSessionShare(prisma, owner, { ...input, sessionId: externalId },
      { userId: f.memberId }, await f.people(owner)), /Session not found/u)
    await assert.rejects(prisma.executorHostSessionShare.create({ data: { ...input,
      sessionId: externalId, userId: f.memberId } }), /exact recipient subjects/u)
    assert.equal(await canReadExecutorSession(prisma, member, { ...input, sessionId: externalId }), false)
    assert.equal(await canReadExecutorSession(prisma, { ...member, tenant: { ...member.tenant,
      teamId: randomUUID() } }, input), false)
    for (const data of [{ pairingOwnerUserId: f.adminId }, { pairingTeamId: 'different-team' }, { scopeKind: 'organization' as const }]) {
      await assert.rejects(prisma.executor.update({ where: { id: f.executorId }, data }), /new executor pairing/u)
    }
    assert.equal(await canReadExecutorSession(prisma, member, input), true, 'refused retargeting does not erase a valid grant')
    f.allowed.delete(f.memberId)
    assert.equal((await prepareActorHumanAuthority(f.admission, f.sourceFor(f.memberId), { fresh: true })).decision.status, 'denied')
    await f.raw.uoaAssuranceCredential.update({ where: { id: f.proofs.get(f.memberId)! },
      data: { revokedAt: new Date() } })
    assert.equal(await canReadExecutorSession(prisma, member, input), false)
    await changeExecutorSessionShare(prisma, owner, input, { removeUserId: f.memberId })
    assert.equal(await prisma.executorHostSessionShare.count({ where: input }), 0)
    assert.equal(await f.raw.organizationMember.count({ where: { organizationId: f.organizationId } }), 0)
    assert.equal(await f.raw.teamMember.count({ where: { teamId: f.teamId } }), 0)
  } finally { t.mock.timers.reset(); await f.cleanup() }
})
