import assert from 'node:assert/strict'
import { createPublicKey, generateKeyPairSync, randomUUID, verify } from 'node:crypto'
import test from 'node:test'
import { createUoaAssuranceResolver, createUoaHumanAdmission, encryptWithKeyRing,
  prepareActorHumanAuthority, toEncryptionKeyRing } from '@nessie/runtime'
import { EXISTING_CODING_SESSION_OWNER_KEY, type ExecutorLocalMcpReport } from '@nessie/schemas'
import { canReadExecutorSession, changeExecutorSessionShare, listExecutorHostSessions,
  listExecutorSessionShares, prepareExecutorSharingPeople, readExecutorSessionView,
  requestExecutorSessionAction, readExecutorSessionAction, getExecutorForUser, getExecutorAccessView } from '../src/index.js'
import { leaseTestPrisma, seedLeaseWorld } from './lease-fixture.js'
import { encryptExecutorCommandJson } from '../src/executor-command-codec.js'

const databaseTest = process.env.DATABASE_URL ? test : test.skip
const encryption = 'isolated-session-authority-fixture'
const settings = { authBaseUrl: 'https://uoa.test', sourceDomain: 'nessie.test',
  configUrl: 'https://nessie.test/config', kid: 'test', clientSecret: 'fixture',
  privateKeyPem: generateKeyPairSync('rsa', { modulusLength: 2048 }).privateKey.export({
    type: 'pkcs8', format: 'pem' }).toString() }

databaseTest('bound session reads and grants need live UOA authority, with no durable people or membership mirrors', async t => {
  const prisma = leaseTestPrisma()
  const world = await seedLeaseWorld(prisma, { codingSessions: true, pairingOwner: 'holder', scope: 'private' })
  const teamId = world.holderContext.tenant.teamId!
  const externalOrgId = randomUUID()
  const externalTeamId = randomUUID()
  const users = [world.holderId, world.memberId, world.adminId]
  const proofs = new Map(users.map(userId => [userId, randomUUID()]))
  const allowed = new Set(users)
  const sessionId = randomUUID()
  const siblingId = randomUUID()
  const externalId = randomUUID()
  const input = { executorId: world.executorId, sessionId }
  try {
    await prisma.organization.update({ where: { id: world.organizationId }, data: { externalOrgId } })
    await prisma.team.update({ where: { id: teamId }, data: { externalOrgId, externalTeamId } })
    await prisma.executor.update({ where: { id: world.executorId }, data: { pairingTeamId: externalTeamId } })
    for (const userId of users) {
      await prisma.user.update({ where: { id: userId }, data: { uoaSub: userId, email: null, displayName: null } })
      await prisma.uoaAssuranceCredential.create({ data: {
        id: proofs.get(userId)!, assuranceId: userId, subject: userId, organizationId: externalOrgId,
        teamId: externalTeamId, tokenVersion: 1, clientDomain: settings.sourceDomain,
        expiresAt: new Date(Date.now() + 600_000),
        ...encryptWithKeyRing(toEncryptionKeyRing(encryption), 'uoa.assurance', `fixture-${userId}`),
      } })
    }
    await prisma.organizationMember.deleteMany({ where: { organizationId: world.organizationId } })
    const admission = createUoaHumanAdmission(prisma, { settings,
      assuranceResolver: createUoaAssuranceResolver(prisma, encryption), resolveHost: async () => ['93.184.216.34'],
      fetchImpl: async (url: URL, init) => {
        const token = new Headers(init?.headers).get('x-uoa-subject-assertion')!
        const [header, payload, signature] = token.split('.')
        assert.equal(verify('RSA-SHA256', Buffer.from(`${header}.${payload}`), createPublicKey(settings.privateKeyPem),
          Buffer.from(signature!, 'base64url')), true)
        const claims = JSON.parse(Buffer.from(payload!, 'base64url').toString()) as { sub: string }
        const subject = claims.sub
        if (url.pathname === '/org/assurance/validate') return new Response(JSON.stringify({
          ok: true, active: true, assurance_id: subject, method: 'sso', policy_generation: 1,
          expires_at: new Date(Date.now() + 600_000).toISOString(),
          recheck_by: new Date(Date.now() + 60_000).toISOString(),
        }), { status: 200 })
        return new Response(JSON.stringify({ org: { org_id: externalOrgId,
          org_role: subject === world.adminId ? 'admin' : 'member', teams: allowed.has(subject) ? [externalTeamId] : [],
          team_roles: { [externalTeamId]: 'member' },
        } }), { status: 200 })
      } }, () => Date.now())
    const actorFor = async (userId: string) => {
      const actor = world.contextFor(userId, { uoaIdentity: { subject: userId, organizationId: externalOrgId,
        teamId: externalTeamId, tokenVersion: 1, assuranceCredentialId: proofs.get(userId)! } })
      return (await prepareActorHumanAuthority(admission, actor, { fresh: true })).actorContext!
    }
    const owner = await actorFor(world.holderId)
    const member = await actorFor(world.memberId)
    const admin = await actorFor(world.adminId)
    assert.ok(owner && member && admin)
    await prisma.executorHostSession.createMany({ data: [sessionId, siblingId, externalId].map(id => ({
      executorId: world.executorId, sessionId: id,
      ownerKey: id === externalId ? EXISTING_CODING_SESSION_OWNER_KEY : `sha256:${'a'.repeat(64)}`,
      title: 'Synthetic session', agent: 'codex', root: 'fixture', status: 'working', reportedAt: new Date(),
      requestedUntil: new Date(0),
    })) })
    const localMcp: ExecutorLocalMcpReport = [{ server: 'coding-sessions', available: true, observedAt: new Date().toISOString(),
      codingSessions: [sessionId, siblingId, externalId].map(id => ({ sessionId: id,
        ownerKey: id === externalId ? EXISTING_CODING_SESSION_OWNER_KEY : `sha256:${'a'.repeat(64)}`,
        title: id === sessionId ? 'Shared synthetic title' : 'Private sibling title', agent: 'codex', root: 'fixture',
        status: 'working', updatedAt: new Date().toISOString(),
      })) }]
    await prisma.executor.update({ where: { id: world.executorId }, data: { localMcp } })
    const metadata = async (actor: typeof owner, client = prisma) => (
      await getExecutorAccessView(client, actor, world.executorId)
    )?.localMcp?.flatMap(entry => entry.codingSessions ?? []).map(session => session.sessionId)
    assert.deepEqual(await metadata(owner), [sessionId, siblingId, externalId])
    assert.deepEqual(await metadata(admin), [], 'explicit computer admin has no private metadata grant')
    assert.equal(await canReadExecutorSession(prisma, owner, input), true)
    assert.equal(await canReadExecutorSession(prisma, admin, input), false, 'machine administration is not session access')
    await assert.rejects(readExecutorSessionView(prisma, encryption, admin, input), /Session not found/u)
    assert.equal(await canReadExecutorSession(prisma, member, input), false)
    assert.equal(await canReadExecutorSession(prisma, JSON.parse(JSON.stringify(owner)), input), false,
      'roles and serialized proof cannot forge a consumed authority receipt')
    await prisma.executorHostSessionShare.create({ data: { ...input, userId: world.memberId } })
    assert.equal(await canReadExecutorSession(prisma, member, input), false,
      'legacy bound grants with unknown owner/team provenance need explicit renewal')
    const prepared = await prepareExecutorSharingPeople(owner, async () => [{ userId: world.memberId, name: 'Current UOA person' }])
    await assert.rejects(changeExecutorSessionShare(prisma, owner, input, { email: 'mirror@example.test' }, prepared))
    await assert.rejects(changeExecutorSessionShare(prisma, owner, input, { userId: world.memberId },
      JSON.parse(JSON.stringify(prepared))), { code: 'EXECUTOR_FRESH_VERIFICATION_REQUIRED' })
    const absent = await prepareExecutorSharingPeople(owner, async () => [])
    await assert.rejects(changeExecutorSessionShare(prisma, owner, input, { userId: world.memberId }, absent),
      /Session not found/u)
    t.mock.timers.enable({ apis: ['Date'], now: Date.now() + 30_001 })
    await assert.rejects(changeExecutorSessionShare(prisma, owner, input, { userId: world.memberId }, prepared),
      { code: 'EXECUTOR_FRESH_VERIFICATION_REQUIRED' })
    t.mock.timers.reset()
    await changeExecutorSessionShare(prisma, owner, input, { userId: world.memberId }, prepared)
    await prisma.executorHostSession.update({ where: { executorId_sessionId: input }, data: {
      capturedAt: new Date(), screenCiphertext: encryptExecutorCommandJson(encryption, {
        ansi: 'Synthetic shared output', cols: 80, rows: 24, kind: 'terminal', capturedAt: new Date().toISOString(),
      }),
      conversationCiphertext: encryptExecutorCommandJson(encryption, {
        messages: [], truncated: false, capturedAt: new Date().toISOString(), sendMode: 'managed', canInterrupt: true,
      }),
    } })
    const shared = await readExecutorSessionView(prisma, encryption, member, input)
    assert.equal(shared.screen?.ansi, 'Synthetic shared output')
    assert.equal(shared.canShare, false)
    assert.equal(shared.canInteract, false)
    assert.deepEqual((await listExecutorHostSessions(prisma, member)).data.map(row => row.sessionId), [sessionId])
    assert.equal(await getExecutorForUser(prisma, member, world.executorId), null, 'no whole-computer read grant')
    assert.equal(await getExecutorAccessView(prisma, member, world.executorId), null)
    assert.equal(await canReadExecutorSession(prisma, member, { ...input, sessionId: siblingId }), false)
    await assert.rejects(requestExecutorSessionAction(prisma, encryption, member, input,
      { id: randomUUID(), kind: 'managed', text: 'Synthetic input' }), /Session not found/u)
    const actionId = randomUUID()
    assert.equal((await requestExecutorSessionAction(prisma, encryption, owner, input,
      { id: actionId, kind: 'managed', text: 'Synthetic owner input' })).state, 'pending')
    assert.equal((await readExecutorSessionAction(prisma, owner, input, actionId)).state, 'pending')
    await assert.rejects(readExecutorSessionAction(prisma, member, input, actionId), /Session not found/u)
    assert.deepEqual(await listExecutorSessionShares(prisma, owner, input), [
      { userId: world.memberId, displayName: null, email: '' },
    ], 'bound service returns stable references for post-admission live display hydration')
    // Computer administration is an existing product grant; a session share alone grants no computer access.
    const managementRecipient = await prepareExecutorSharingPeople(owner, async () => [
      { userId: world.adminId, name: 'Current UOA administrator' },
    ])
    await changeExecutorSessionShare(prisma, owner, input, { userId: world.adminId }, managementRecipient)
    assert.deepEqual(await metadata(admin), [sessionId], 'one read share never exposes sibling or external summaries')
    const revokedDuringRead = prisma.$extends({ query: { executor: { findUnique: async ({ args, query }) => {
      const row = await query(args)
      if (args.select?.localMcp) await prisma.uoaAssuranceCredential.update({
        where: { id: proofs.get(world.adminId)! }, data: { revokedAt: new Date() },
      })
      return row
    } } } })
    assert.deepEqual(await metadata(admin, revokedDuringRead as unknown as typeof prisma), [],
      'UOA credential revocation during snapshot hydration defeats the earlier computer admission')
    await prisma.uoaAssuranceCredential.update({ where: { id: proofs.get(world.adminId)! }, data: { revokedAt: null } })
    const revoking = prisma.$extends({ query: { executorHostSessionShare: { findMany: async ({ args, query }) => {
      const rows = await query(args)
      await prisma.executorHostSessionShare.deleteMany({ where: input })
      return rows
    } } } })
    assert.equal(await canReadExecutorSession(revoking as unknown as typeof prisma, member, input), false,
      'revocation between grant discovery and the final content query wins')
    await changeExecutorSessionShare(prisma, owner, input, { userId: world.adminId }, managementRecipient)
    assert.deepEqual(await metadata(admin, revoking as unknown as typeof prisma), [],
      'management snapshot admission rechecks bound share provenance in its final query')
    await changeExecutorSessionShare(prisma, owner, input, { userId: world.memberId }, prepared)
    await assert.rejects(changeExecutorSessionShare(prisma, owner, { ...input, sessionId: externalId },
      { userId: world.memberId }, prepared), /Session not found/u)
    await prisma.executorHostSessionShare.create({
      data: { ...input, sessionId: externalId, userId: world.memberId },
    })
    assert.equal(await canReadExecutorSession(prisma, member, { ...input, sessionId: externalId }), false)
    const switched = { ...member, tenant: { ...member.tenant, teamId: randomUUID() } }
    assert.equal(await canReadExecutorSession(prisma, switched, input), false)
    await prisma.executor.update({ where: { id: world.executorId }, data: { pairingOwnerUserId: world.adminId } })
    assert.equal(await canReadExecutorSession(prisma, member, input), false, 'a share cannot follow a new pairing owner')
    assert.equal(await canReadExecutorSession(prisma, owner, input), false)
    await prisma.executor.update({ where: { id: world.executorId }, data: { pairingOwnerUserId: world.holderId } })
    await prisma.executor.update({ where: { id: world.executorId }, data: { pairingTeamId: 'different-team' } })
    assert.equal(await canReadExecutorSession(prisma, owner, input), false)
    assert.equal(await canReadExecutorSession(prisma, member, input), false)
    await prisma.executor.update({ where: { id: world.executorId },
      data: { pairingTeamId: externalTeamId, scopeKind: 'organization' } })
    assert.equal(await canReadExecutorSession(prisma, member, input), false)
    await prisma.executor.update({ where: { id: world.executorId }, data: { scopeKind: 'private' } })
    allowed.delete(world.memberId)
    assert.equal(await actorFor(world.memberId), undefined, 'fresh admission excludes withdrawn UOA team members')
    await prisma.uoaAssuranceCredential.update({
      where: { id: proofs.get(world.memberId)! }, data: { revokedAt: new Date() },
    })
    assert.equal(await canReadExecutorSession(prisma, member, input), false, 'revocation beats an unexpired admission')
    assert.equal((await getExecutorAccessView(prisma, member, world.executorId)), null,
      'withdrawn UOA authority cannot reuse computer or session grants')
    await changeExecutorSessionShare(prisma, owner, input, { removeUserId: world.memberId })
    assert.equal(await prisma.executorHostSessionShare.count({ where: input }), 0)
    assert.equal(await prisma.organizationMember.count({ where: { organizationId: world.organizationId } }), 0)
    assert.equal(await prisma.teamMember.count({ where: { teamId } }), 0)
    t.mock.timers.enable({ apis: ['Date'], now: Date.now() + 60_001 })
    assert.equal(await canReadExecutorSession(prisma, owner, input), false, 'expired authority cannot disclose output')
    t.mock.timers.reset()
  } finally {
    await prisma.uoaAssuranceCredential.deleteMany({ where: { id: { in: [...proofs.values()] } } })
    await world.cleanup()
    await prisma.$disconnect()
  }
})
