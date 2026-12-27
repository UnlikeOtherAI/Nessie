import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import test from 'node:test'

import Fastify from 'fastify'
import { PrismaClient } from '@prisma/client'
import {
  issueCallActionToken, callActionSubscriptionDigest, callActionTargetDigest,
  startCallForUser,
} from '@nessie/team-admin'

import { createUoaHumanAdmission } from '@nessie/runtime'
import { registerCallRoutes } from '../src/routes/calls.js'
import type { RouteDeps } from '../src/routes/types.js'
import { acceptCallInvite } from '../src/services/calls.js'

const runDatabaseTest = process.env.DATABASE_URL ? test : test.skip
const AUTH_SECRET = 'call-action-response-test-secret'
const jitsi = { callLink: { env: { NESSIE_JITSI_DOMAIN: 'meet.example.test' } } }

runDatabaseTest('delayed End cannot end a replacement meeting in the same channel', async t => {
  const prisma = new PrismaClient()
  const app = Fastify({ logger: false })
  const org = await prisma.organization.create({ data: { name: `end-call-${randomUUID()}` } })
  const caller = await prisma.user.create({ data: { displayName: 'Caller', email: `${randomUUID()}@example.test` } })
  const guest = await prisma.user.create({ data: { displayName: 'Guest', email: `${randomUUID()}@example.test` } })
  const ids = [caller.id, guest.id]
  t.after(async () => {
    await app.close()
    await prisma.$executeRaw`DELETE FROM queue_jobs WHERE payload->>'callId' IN
      (SELECT id::text FROM calls WHERE channel_id IN (SELECT id FROM channels WHERE organization_id = ${org.id}::uuid))`
    await prisma.organization.delete({ where: { id: org.id } })
    await prisma.user.deleteMany({ where: { id: { in: ids } } })
    await prisma.$disconnect()
  })
  const project = await prisma.project.create({ data: { name: 'project', organizationId: org.id } })
  const team = await prisma.team.create({ data: { name: 'team', projectId: project.id, callProvider: 'jitsi' } })
  await prisma.organizationMember.createMany({ data: ids.map(userId => ({ organizationId: org.id, userId })) })
  await prisma.teamMember.createMany({ data: ids.map(userId => ({ teamId: team.id, userId })) })
  const channel = await prisma.channel.create({ data: {
    label: 'calls', slug: 'calls', organizationId: org.id, projectId: project.id, teamId: team.id,
    members: { create: ids.map(userId => ({ userId })) },
  } })
  const tenant = { organizationId: org.id, teamId: team.id }
  registerCallRoutes(app, {
    prisma, personDisplays: { resolve: async () => [] },
    realtimeHub: { publishWs: async () => undefined },
    getChannelIfMember: async (user: string, organization: string, room: string, selected: string) =>
      user === caller.id && organization === org.id && room === channel.id && selected === team.id ? channel : null,
    requireActorContext: () => ({
      actor: { actorId: caller.id, actorType: 'user' }, tenant, actionContext: { requestId: randomUUID() },
    }),
  } as unknown as RouteDeps)
  const start = async () => {
    const call = await startCallForUser(prisma, { actingUserId: caller.id, channelId: channel.id }, jitsi)
    await acceptCallInvite(prisma, call.id, guest.id, { ...tenant, userId: guest.id })
    return call.id
  }
  const end = (id: string) => app.inject({ method: 'POST', url: `/api/v1/messaging/calls/${id}/end`, payload: {} })
  const first = await start()
  assert.equal((await end(first)).statusCode, 200)
  const second = await start()
  const delayed = await end(first)
  assert.equal(delayed.statusCode, 409)
  assert.equal(delayed.json<{ error: { code: string } }>().error.code, 'CALL_NOT_ACTIVE')
  assert.equal((await prisma.call.findUniqueOrThrow({ where: { id: second } })).status, 'active')
  assert.equal((await end(second)).statusCode, 200)
})

runDatabaseTest('Web Push response tokens stay valid for another ringing invitee and remain single-use', async (t) => {
  const prisma = new PrismaClient()
  const suffix = randomUUID()
  const org = await prisma.organization.create({ data: { name: `call-action-${suffix}` } })
  const project = await prisma.project.create({ data: { name: 'project', organizationId: org.id } })
  const team = await prisma.team.create({ data: { callProvider: 'jitsi', name: 'team', projectId: project.id } })
  const caller = await prisma.user.create({ data: { displayName: 'Caller', email: `caller-${suffix}@example.test` } })
  const decliningInvitee = await prisma.user.create({ data: { displayName: 'Declining invitee', email: `declining-invitee-${suffix}@example.test` } })
  const acceptingInvitee = await prisma.user.create({ data: { displayName: 'Accepting invitee', email: `accepting-invitee-${suffix}@example.test` } })
  const outsider = await prisma.user.create({ data: { displayName: 'Outsider', email: `outsider-${suffix}@example.test` } })
  await prisma.organizationMember.createMany({ data: [
    { organizationId: org.id, userId: caller.id },
    { organizationId: org.id, userId: decliningInvitee.id },
    { organizationId: org.id, userId: acceptingInvitee.id },
  ] })
  const channel = await prisma.channel.create({
    data: {
      label: 'calls', slug: 'calls', organizationId: org.id, projectId: project.id, teamId: team.id,
      members: { create: [{ userId: caller.id }, { userId: decliningInvitee.id }, { userId: acceptingInvitee.id }] },
    },
  })
  await prisma.teamMember.createMany({ data: [caller, decliningInvitee, acceptingInvitee]
    .map(user => ({ teamId: team.id, userId: user.id })) })
  const call = await startCallForUser(prisma, { actingUserId: caller.id, channelId: channel.id }, jitsi)
  const app = Fastify({ logger: false })
  registerCallRoutes(app, {
    authSecret: AUTH_SECRET,
    humanAuthority: createUoaHumanAdmission(prisma),
    getChannelIfMember: async () => null,
    getVisibleChannel: async () => null,
    prisma,
    realtimeHub: { publishWs: async () => undefined },
    requireActorContext: () => null,
  } as unknown as RouteDeps)
  t.after(async () => {
    await app.close()
    await prisma.$executeRaw`DELETE FROM queue_jobs WHERE payload->>'callId' = ${call.id}`
    await prisma.organization.delete({ where: { id: org.id } }).catch(() => undefined)
    await prisma.user.deleteMany({ where: { id: { in:
      [caller.id, decliningInvitee.id, acceptingInvitee.id, outsider.id] } } })
    await prisma.$disconnect()
  })

  const expiresAt = Math.floor(call.ringExpiresAt!.getTime() / 1000)
  type Subscription = Awaited<ReturnType<typeof prisma.webPushSubscription.create>>
  const subscriptions = new Map<string, Subscription>()
  for (const user of [decliningInvitee, acceptingInvitee, outsider]) {
    subscriptions.set(user.id, await prisma.webPushSubscription.create({ data: {
      organizationId: org.id, userId: user.id, endpoint: `https://push.example/${randomUUID()}`,
      p256dh: 'fixture-public-key', auth: 'fixture-auth',
    } }))
  }
  const token = (userId: string, action: 'accept' | 'decline') => {
    const subscription = subscriptions.get(userId)!
    return issueCallActionToken({ action, callId: call.id, expiresAt, userId,
      organizationId: org.id, teamId: team.id, revision: call.revision,
      inviteId: call.invites.find(invite => invite.userId === userId)?.id ?? randomUUID(),
      targetDigest: callActionTargetDigest(call), endpointKind: 'webpush', endpointId: subscription.id,
      sourceDigest: callActionSubscriptionDigest(subscription),
    }, AUTH_SECRET)
  }
  const wrongUserToken = token(outsider.id, 'accept')
  const wrongUser = await app.inject({
    method: 'POST',
    url: `/api/v1/messaging/calls/${call.id}/respond`,
    payload: { token: wrongUserToken },
  })
  assert.equal(wrongUser.statusCode, 401)
  assert.equal(wrongUser.body.includes('meetingUri'), false)

  const declineToken = token(decliningInvitee.id, 'decline')
  const acceptToken = token(acceptingInvitee.id, 'accept')
  const renewed = subscriptions.get(acceptingInvitee.id)!
  await prisma.webPushSubscription.update({ where: { id: renewed.id },
    data: { lastSeenAt: new Date(renewed.lastSeenAt.getTime() + 1) } })
  const stale = await app.inject({ method: 'POST', url: `/api/v1/messaging/calls/${call.id}/respond`, payload: { token: acceptToken } })
  assert.equal(stale.statusCode, 401, 'a renewed endpoint cannot adopt a previously issued action')
  subscriptions.set(acceptingInvitee.id, await prisma.webPushSubscription.findUniqueOrThrow({
    where: { id: renewed.id } }))
  const freshAcceptToken = token(acceptingInvitee.id, 'accept')
  const declined = await app.inject({
    method: 'POST',
    url: `/api/v1/messaging/calls/${call.id}/respond`,
    payload: { token: declineToken },
  })
  assert.equal(declined.statusCode, 204)
  const afterDecline = await prisma.call.findUniqueOrThrow({ where: { id: call.id } })
  assert.equal(afterDecline.status, 'ringing')
  assert.equal(afterDecline.revision, call.revision + 1)

  const accepted = await app.inject({
    method: 'POST',
    url: `/api/v1/messaging/calls/${call.id}/respond`,
    payload: { token: freshAcceptToken },
  })
  assert.equal(accepted.statusCode, 204)
  assert.equal(accepted.body, '')

  const replay = await app.inject({
    method: 'POST',
    url: `/api/v1/messaging/calls/${call.id}/respond`,
    payload: { token: freshAcceptToken },
  })
  assert.equal(replay.statusCode, 401)
  assert.equal(replay.body.includes('meetingUri'), false)
  const [declinedInvite, acceptedInvite, completedCall] = await Promise.all([
    prisma.callInvite.findUniqueOrThrow({
      where: { callId_userId: { callId: call.id, userId: decliningInvitee.id } },
    }),
    prisma.callInvite.findUniqueOrThrow({
      where: { callId_userId: { callId: call.id, userId: acceptingInvitee.id } },
    }),
    prisma.call.findUniqueOrThrow({ where: { id: call.id } }),
  ])
  assert.equal(declinedInvite.state, 'declined')
  assert.equal(acceptedInvite.state, 'accepted')
  assert.equal(completedCall.status, 'active')
})

runDatabaseTest('the call-start route refuses a channel outside the session organization', async (t) => {
  const prisma = new PrismaClient()
  const suffix = randomUUID()
  const sessionOrg = await prisma.organization.create({ data: { name: `call-session-${suffix}` } })
  const targetOrg = await prisma.organization.create({ data: { name: `call-target-${suffix}` } })
  const project = await prisma.project.create({ data: { name: 'project', organizationId: targetOrg.id } })
  const team = await prisma.team.create({ data: { callProvider: 'jitsi', name: 'team', projectId: project.id } })
  const caller = await prisma.user.create({ data: { displayName: 'Caller', email: `cross-org-caller-${suffix}@example.test` } })
  const invitee = await prisma.user.create({ data: { displayName: 'Invitee', email: `cross-org-invitee-${suffix}@example.test` } })
  await prisma.organizationMember.createMany({ data: [
    { organizationId: sessionOrg.id, userId: caller.id },
    { organizationId: targetOrg.id, userId: caller.id },
    { organizationId: targetOrg.id, userId: invitee.id },
  ] })
  const channel = await prisma.channel.create({
    data: {
      label: 'calls', slug: 'calls', organizationId: targetOrg.id, projectId: project.id, teamId: team.id,
      members: { create: [{ userId: caller.id }, { userId: invitee.id }] },
    },
  })
  const app = Fastify({ logger: false })
  registerCallRoutes(app, {
    authSecret: AUTH_SECRET,
    getChannelIfMember: async () => null,
    getVisibleChannel: async () => null,
    prisma,
    realtimeHub: { publishWs: async () => undefined },
    requireActorContext: () => ({
      actionContext: { requestId: randomUUID() },
      actor: { actorId: caller.id, actorType: 'user' },
      tenant: { organizationId: sessionOrg.id, teamId: team.id },
    }),
  } as unknown as RouteDeps)
  t.after(async () => {
    await app.close()
    await prisma.organization.deleteMany({ where: { id: { in: [sessionOrg.id, targetOrg.id] } } })
    await prisma.user.deleteMany({ where: { id: { in: [caller.id, invitee.id] } } })
    await prisma.$disconnect()
  })

  const response = await app.inject({ method: 'POST', url: `/api/v1/messaging/channels/${channel.id}/call` })

  assert.equal(response.statusCode, 404)
  assert.equal((response.json() as { error: { code: string } }).error.code, 'CHANNEL_NOT_FOUND')
  assert.equal(await prisma.call.count({ where: { channelId: channel.id } }), 0)
})
