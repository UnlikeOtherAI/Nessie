import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { PrismaClient } from '@prisma/client'
import { OPERATION_RECEIPT_SCOPE } from '@nessie/db'
import type { HumanAuthorityAdmission, HumanAuthorityDecision } from '@nessie/runtime'
import type { LivePersonDisplayResolver } from '@nessie/team-admin'
import type { PushPayload } from '@nessie/push'
import { deliverToRecipients } from '../../src/control/push-delivery-core.js'
import { admitPushRecipient, PushRecipientDeniedError } from '../../src/control/push-recipient-authority.js'
import { deliverWebPush } from '../../src/control/web-push-delivery.js'
import { HumanAuthorityDeferredError } from '../../src/run/human-authority.js'
import { runDatabaseTest } from './support.js'

const seed = async (prisma: PrismaClient) => {
  const externalOrgId = randomUUID()
  const externalTeamId = randomUUID()
  const org = await prisma.organization.create({ data: { name: 'Push authority fixture', externalOrgId } })
  const user = await prisma.user.create({ data: { uoaSub: randomUUID() } })
  const project = await prisma.project.create({ data: { name: 'Push fixture', organizationId: org.id } })
  const team = await prisma.team.create({ data: { projectId: project.id, externalOrgId, externalTeamId } })
  await prisma.project.update({ where: { id: project.id }, data: { teamId: team.id } })
  const channel = await prisma.channel.create({ data: { organizationId: org.id, projectId: project.id,
    teamId: team.id, label: 'Product room', slug: randomUUID(), visibility: 'private',
    members: { create: { userId: user.id } } } })
  const proof = { subject: user.uoaSub!, organizationId: externalOrgId, teamId: externalTeamId,
    tokenVersion: 4, assuranceCredentialId: randomUUID() }
  const token = await prisma.deviceToken.create({ data: { organizationId: org.id, userId: user.id,
    platform: 'android', token: randomUUID(), uoaIdentity: proof } })
  return { org, team, user, channel, proof, token }
}
type Seed = Awaited<ReturnType<typeof seed>>
const setup = async (t: { after(fn: () => Promise<void>): void }) => {
  const prisma = new PrismaClient()
  const fixture = await seed(prisma)
  t.after(async () => {
    await prisma.organization.delete({ where: { id: fixture.org.id } })
    await prisma.user.delete({ where: { id: fixture.user.id } })
    await prisma.$disconnect()
  })
  return { prisma, fixture }
}
const allowed = (fixture: Seed): HumanAuthorityDecision => ({ status: 'allowed', recheckBy: new Date(Date.now() + 30_000),
  entitlements: { kind: 'uoa', organizationId: fixture.org.id, userId: fixture.user.id, organizationRole: 'member',
    teamIds: [fixture.team.id], teamRoles: { [fixture.proof.teamId]: 'member' } } })
const admission = (read: HumanAuthorityAdmission extends (scope: infer Scope) => unknown
  ? (scope: Scope) => Promise<HumanAuthorityDecision> : never) => read as HumanAuthorityAdmission
const input = (prisma: PrismaClient, fixture: Seed, humanAuthorityAdmission: HumanAuthorityAdmission) => ({
  prisma, humanAuthorityAdmission, apnsCreds: null, fcmCreds: { serviceAccountJson: '{}' },
  recipientIds: [fixture.user.id], organizationId: fixture.org.id, deepLinkUrl: `/channels/${fixture.channel.id}`,
  surface: { kind: 'channel' as const, channelId: fixture.channel.id, threadId: '', rootMessageId: null },
  now: () => new Date(), notificationKey: `fixture:${randomUUID()}`, bypassSurfaceSuppression: true,
  retryDelayMs: () => 0, payload: { title: 'Product room', body: 'Product notice', badge: 99 },
})

runDatabaseTest('native pushes prove each endpoint independently without a copied UOA membership or profile', async t => {
  const { prisma, fixture } = await setup(t)
  const nextProof = { ...fixture.proof, assuranceCredentialId: randomUUID() }
  const successor = await prisma.deviceToken.create({ data: { organizationId: fixture.org.id,
    userId: fixture.user.id, platform: 'android', token: randomUUID(), uoaIdentity: nextProof } })
  const seen: string[] = []
  const sent: Array<{ token: string; payload: PushPayload }> = []
  const displays = { resolve: async (_db: unknown, scope: { identity?: unknown; userIds: string[] }) => {
    assert.deepEqual(scope.identity, nextProof)
    return scope.userIds.map(userId => ({ userId, displayName: 'Current canonical name' }))
  } } as LivePersonDisplayResolver
  const result = await deliverToRecipients({ ...input(prisma, fixture, admission(async scope => {
    assert.equal(scope.teamId, fixture.team.id)
    assert.equal(scope.userId, fixture.user.id)
    const id = scope.uoaIdentity?.assuranceCredentialId
    assert.ok(id)
    seen.push(id)
    return id === nextProof.assuranceCredentialId ? allowed(fixture) : { status: 'denied', interactionRequired: true }
  })), personDisplays: displays,
  payloadForRecipient: async (recipient, payload) => ({ ...payload,
    title: await recipient.personName(fixture.user.id) ?? 'Unknown person' }),
  senders: { sendApns: async () => { throw new Error('Unexpected APNs') }, sendFcm: async (_creds, target, payload) => {
    sent.push({ token: target.token, payload }); return { ok: true, status: 200, deadToken: false }
  } } })
  assert.deepEqual(result, { sent: 1, failed: 0, pruned: 0 })
  assert.deepEqual(new Set(seen), new Set([fixture.proof.assuranceCredentialId, nextProof.assuranceCredentialId]))
  assert.deepEqual(sent, [{ token: successor.token,
    payload: { title: 'Current canonical name', body: 'Product notice', badge: undefined } }])
  assert.equal(await prisma.organizationMember.count({ where: { organizationId: fixture.org.id } }), 0)
  assert.equal((await prisma.user.findUniqueOrThrow({ where: { id: fixture.user.id } })).displayName, null)
})

runDatabaseTest('a native retry rechecks its original endpoint proof after a transient provider failure', async t => {
  const { prisma, fixture } = await setup(t)
  let revoked = false
  let calls = 0
  let admissions = 0
  const result = await deliverToRecipients({ ...input(prisma, fixture, admission(async scope => {
    assert.deepEqual(scope.uoaIdentity, fixture.proof)
    admissions += 1
    return revoked ? { status: 'denied', interactionRequired: true } : allowed(fixture)
  })), senders: { sendApns: async () => { throw new Error('Unexpected APNs') }, sendFcm: async () => {
    calls += 1; revoked = true
    return { ok: false, status: 503, deadToken: false, error: 'temporary' }
  } } })
  assert.equal(calls, 1)
  assert.equal(admissions, 2)
  assert.equal(result.sent, 0)
  assert.equal(await prisma.operationReceipt.count({
    where: { scopeKind: OPERATION_RECEIPT_SCOPE.PUSH_SEND_CLAIM, organizationId: fixture.org.id },
  }), 0)
  assert.equal(await prisma.deviceToken.count({ where: { id: fixture.token.id, inactiveAt: null } }), 1)
})

runDatabaseTest('an authority outage releases the native claim and leaves the notification retryable', async t => {
  const { prisma, fixture } = await setup(t)
  const request = input(prisma, fixture, admission(async () => ({ status: 'unavailable' })))
  let calls = 0
  const senders = { sendApns: async () => { throw new Error('Unexpected APNs') }, sendFcm: async () => {
    calls += 1; return { ok: true as const, status: 200, deadToken: false }
  } }
  await assert.rejects(deliverToRecipients({ ...request, senders }), HumanAuthorityDeferredError)
  assert.equal(calls, 0)
  assert.equal(await prisma.operationReceipt.count({
    where: { scopeKind: OPERATION_RECEIPT_SCOPE.PUSH_SEND_CLAIM, organizationId: fixture.org.id },
  }), 0)
  const result = await deliverToRecipients({ ...request, senders,
    humanAuthorityAdmission: admission(async () => allowed(fixture)) })
  assert.equal(result.sent, 1)
})

runDatabaseTest('web pushes refuse withdrawn original proof without pruning a valid subscription', async t => {
  const { prisma, fixture } = await setup(t)
  const subscription = await prisma.webPushSubscription.create({ data: { organizationId: fixture.org.id,
    userId: fixture.user.id, endpoint: `https://push.example.test/${randomUUID()}`, p256dh: 'fixture', auth: 'fixture',
    uoaIdentity: fixture.proof } })
  const authority = input(prisma, fixture, admission(async scope => {
    assert.deepEqual(scope.uoaIdentity, fixture.proof)
    return { status: 'denied', interactionRequired: true }
  }))
  let sent = false
  const result = await deliverWebPush({ prisma, creds: { publicKey: 'fixture', privateKey: 'fixture',
    subject: 'mailto:fixture@example.test' }, recipientIds: [fixture.user.id], organizationId: fixture.org.id,
  payload: authority.payload, messageId: null, notificationKey: authority.notificationKey,
  deepLinkUrl: authority.deepLinkUrl, prepareRecipient: async (endpoint, payload) => {
    await admitPushRecipient(authority, endpoint); return payload
  }, sender: async () => { sent = true; return { ok: true, status: 201, deadToken: false } } })
  assert.equal(sent, false)
  assert.deepEqual(result, { sent: 0, failed: 0, pruned: 0 })
  assert.equal(await prisma.operationReceipt.count({
    where: { scopeKind: OPERATION_RECEIPT_SCOPE.PUSH_SEND_CLAIM, organizationId: fixture.org.id },
  }), 0)
  assert.equal(await prisma.webPushSubscription.count({ where: { id: subscription.id } }), 1)
})

runDatabaseTest('a different team or missing original endpoint proof never obtains recipient authority', async t => {
  const { prisma, fixture } = await setup(t)
  let reads = 0
  const request = input(prisma, fixture, admission(async () => { reads += 1; return allowed(fixture) }))
  await assert.rejects(admitPushRecipient(request, { ...fixture.token, uoaIdentity: null }), PushRecipientDeniedError)
  await assert.rejects(admitPushRecipient(request, { ...fixture.token,
    uoaIdentity: { ...fixture.proof, teamId: randomUUID() } }), PushRecipientDeniedError)
  assert.equal(reads, 0)
})

runDatabaseTest('deactivation during a remote admission prevents the native provider call', async t => {
  const { prisma, fixture } = await setup(t)
  let sent = false
  const result = await deliverToRecipients({ ...input(prisma, fixture, admission(async () => {
    await prisma.deviceToken.update({ where: { id: fixture.token.id }, data: { inactiveAt: new Date() } })
    return allowed(fixture)
  })), senders: { sendApns: async () => { throw new Error('Unexpected APNs') }, sendFcm: async () => {
    sent = true; return { ok: true, status: 200, deadToken: false }
  } } })
  assert.equal(sent, false)
  assert.equal(result.sent, 0)
  assert.equal(await prisma.operationReceipt.count({
    where: { scopeKind: OPERATION_RECEIPT_SCOPE.PUSH_SEND_CLAIM, organizationId: fixture.org.id },
  }), 0)
})

runDatabaseTest('an old provider failure cannot delete a concurrently renewed native registration', async t => {
  const { prisma, fixture } = await setup(t)
  const replacement = randomUUID()
  const result = await deliverToRecipients({ ...input(prisma, fixture, admission(async () => allowed(fixture))),
    senders: { sendApns: async () => { throw new Error('Unexpected APNs') }, sendFcm: async () => {
      await prisma.deviceToken.update({ where: { id: fixture.token.id }, data: { token: replacement,
        registrationVersion: { increment: 1 } } })
      return { ok: false, status: 404, deadToken: true, error: 'gone' }
    } } })
  assert.equal(result.pruned, 0)
  assert.equal((await prisma.deviceToken.findUniqueOrThrow({ where: { id: fixture.token.id } })).token, replacement)
})
