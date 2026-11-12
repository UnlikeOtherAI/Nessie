import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { PrismaClient } from '@prisma/client'
import { deliverToRecipients } from '../../src/control/push-delivery-core.js'
import { admitPushRecipient, PushRecipientDeniedError } from '../../src/control/push-recipient-authority.js'
import { HumanAuthorityDeferredError } from '../../src/run/human-authority.js'
import { createUoaWorkerAuthorityFixture } from './uoa-worker-authority-fixture.js'
import { runDatabaseTest } from './support.js'

const setup = async (t: { after(fn: () => Promise<void>): void }) => {
  const prisma = new PrismaClient()
  const organization = await prisma.organization.create({ data: { name: null, externalOrgId: randomUUID() } })
  const user = await prisma.user.create({ data: { uoaSub: randomUUID() } })
  const project = await prisma.project.create({ data: { organizationId: organization.id, name: 'Product project' } })
  const team = await prisma.team.create({ data: { projectId: project.id, externalOrgId: organization.externalOrgId,
    externalTeamId: randomUUID(), name: null } })
  const authority = await createUoaWorkerAuthorityFixture(prisma, { organizationId: organization.id, teamId: team.id,
    externalOrganizationId: organization.externalOrgId!, externalTeamId: team.externalTeamId!, users: [user] })
  t.after(async () => {
    await authority.cleanup()
    await prisma.organization.delete({ where: { id: organization.id } })
    await prisma.user.delete({ where: { id: user.id } })
    await prisma.$disconnect()
  })
  const proof = authority.identity(user.id)
  const endpoint = await prisma.deviceToken.create({ data: { organizationId: organization.id, userId: user.id,
    platform: 'android', token: randomUUID(), uoaIdentity: proof } })
  const executor = await prisma.executor.create({ data: { organizationId: organization.id,
    label: 'Private computer', pairingOwnerUserId: user.id, pairingTeamId: team.externalTeamId,
    scopeKind: 'private', status: 'online', privateAssignments: {
      create: { principalKind: 'user', userId: user.id, role: 'admin' },
    } } })
  const session = await prisma.executorHostSession.create({ data: { executorId: executor.id,
    sessionId: randomUUID(), ownerKey: 'fixture', title: 'Private session', root: '/private', agent: 'fixture',
    status: 'working', reportedAt: new Date(), requestedUntil: new Date() } })
  const input = { prisma, organizationId: organization.id, humanAuthorityAdmission: authority.admission,
    surface: { kind: 'ops_usage' as const }, authorityTarget: { kind: 'executor_session' as const,
      executorId: executor.id, sessionId: session.sessionId, teamId: team.id } }
  return { prisma, organization, user, team, authority, proof, endpoint, executor, session, input }
}

runDatabaseTest('session push candidates require exact-session access and the endpoint original custody', async t => {
  const f = await setup(t)
  assert.equal((await admitPushRecipient(f.input, f.endpoint)).userId, f.user.id)
  await assert.rejects(admitPushRecipient({ ...f.input, authorityTarget: { ...f.input.authorityTarget,
    sessionId: randomUUID() } }, f.endpoint), PushRecipientDeniedError)
  await assert.rejects(admitPushRecipient(f.input, { ...f.endpoint, uoaIdentity: null }), PushRecipientDeniedError)
  await f.prisma.executorPrivateAssignment.deleteMany({ where: { executorId: f.executor.id } })
  await assert.rejects(admitPushRecipient(f.input, f.endpoint), PushRecipientDeniedError)
  await f.prisma.executorPrivateAssignment.create({ data: {
    executorId: f.executor.id, userId: f.user.id, principalKind: 'user', role: 'admin',
  } })
  await f.prisma.uoaAssuranceCredential.update({ where: { id: f.proof.assuranceCredentialId },
    data: { revokedAt: new Date() } })
  await f.authority.issueSuccessor(f.user.id)
  await assert.rejects(admitPushRecipient(f.input, f.endpoint), PushRecipientDeniedError,
    'a later login never replaces the receiving endpoint original')
  assert.equal(await f.prisma.organizationMember.count({ where: { organizationId: f.organization.id } }), 0)
})

runDatabaseTest('session push retries recheck the resource grant before another provider attempt', async t => {
  const f = await setup(t)
  let calls = 0
  const result = await deliverToRecipients({ ...f.input, apnsCreds: null, fcmCreds: { serviceAccountJson: '{}' },
    recipientIds: [f.user.id], deepLinkUrl: `/dev/${f.executor.id}/${f.session.sessionId}`,
    now: () => new Date(), notificationKey: `session-fixture:${randomUUID()}`, bypassSurfaceSuppression: true,
    retryDelayMs: () => 0, payload: { title: 'Coding session', body: 'Needs attention' },
    senders: { sendApns: async () => { throw new Error('Unexpected APNs') }, sendFcm: async () => {
      calls++
      await f.prisma.executorPrivateAssignment.deleteMany({ where: { executorId: f.executor.id } })
      return { ok: false, status: 503, deadToken: false, error: 'temporary' }
    } },
  })
  assert.equal(calls, 1)
  assert.equal(result.sent, 0)
  assert.equal(await f.prisma.pushSendClaim.count({ where: { organizationId: f.organization.id } }), 0)
  assert.equal((await f.prisma.deviceToken.findUniqueOrThrow({ where: { id: f.endpoint.id } })).inactiveAt, null)
})

runDatabaseTest('session push authority outage defers without granting delivery', async t => {
  const f = await setup(t)
  f.authority.setUnavailable(true)
  await assert.rejects(admitPushRecipient(f.input, f.endpoint), HumanAuthorityDeferredError)
})
