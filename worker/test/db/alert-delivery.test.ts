import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import test from 'node:test'

import type { PrismaClient } from '@prisma/client'
import type { PushPayload, PushTarget } from '@nessie/push'
import { AT_REST_SECRET_PURPOSE, createApprovalUserAlerts, encryptWithKeyRing,
  userAlertDeliveryKey } from '@nessie/runtime'
import { deliverClientTaskReminder } from '@nessie/team-admin'

import { handleAttentionDispatch } from '../../src/control/attention-dispatch.js'
import type { PushSenders } from '../../src/control/push-delivery-core.js'
import { withWorkerMetaChannel } from './comms-meta-fixture.js'

/*
 * Every alert row queues its own delivery when it is written, and that one job
 * puts `alert.created` in front of an open app and, for an approval request or
 * a task that is due, rings the phone under "assigned work" with text that
 * names nothing the request is about (docs/standards/user-alerts.md, "Live
 * delivery").
 */

const runDatabaseTest = process.env.DATABASE_URL ? test : test.skip

const KEY_RING = {
  activeVersion: 'ci-test',
  keys: { 'ci-test': 'alert-delivery-push-test-root' },
} as const

const withApnsCredential = (prisma: PrismaClient): PrismaClient => {
  const secret = encryptWithKeyRing(KEY_RING, AT_REST_SECRET_PURPOSE.pushCredential, '-----P8-----')
  const doubles: Record<string, unknown> = {
    pushCredential: {
      findMany: async () => [{
        provider: 'apns', secretRef: 'secret_push_apns_alerts', apnsKeyId: 'KEY123',
        apnsTeamId: 'TEAM123', apnsTopic: 'com.example.nessie', apnsEnvironment: 'production',
      }],
    },
    mcpOAuthSecret: { findUnique: async () => ({ ref: 'secret_push_apns_alerts', ...secret }) },
  }
  return new Proxy(prisma, {
    get: (target, property) => {
      if (typeof property === 'string' && property in doubles) return doubles[property]
      const value: unknown = Reflect.get(target, property)
      return typeof value === 'function' ? (value as (...args: unknown[]) => unknown).bind(target) : value
    },
  })
}

const recorders = () => {
  const sent: Array<{ target: PushTarget; payload: PushPayload }> = []
  const frames: Array<{ scopes: unknown; input: { data: Record<string, unknown>; event: string } }> = []
  const senders: PushSenders = {
    sendApns: async (_credentials, target, payload) => {
      sent.push({ target, payload })
      return { ok: true, status: 200, deadToken: false }
    },
    sendFcm: async () => ({ ok: false, status: 0, deadToken: false, error: 'no FCM here' }),
  }
  const realtimeTransport = {
    publishWs: async (scopes: unknown, input: { data: Record<string, unknown>; event: string }) => {
      frames.push({ scopes, input })
      return input as never
    },
  }
  return { frames, sent, senders, realtimeTransport }
}

const deliveryJob = async (prisma: PrismaClient, alertId: string) =>
  prisma.queueJob.findFirst({ where: { idempotencyKey: userAlertDeliveryKey(alertId) } })

runDatabaseTest('an approval request rings its approver with generic text that opens the card', async () => {
  await withWorkerMetaChannel(async ({ prisma, organizationId, teamId, memberId }) => {
    await prisma.deviceToken.create({
      data: { organizationId, userId: memberId, platform: 'ios', token: `apns-${randomUUID()}` },
    })
    const channel = await prisma.channel.create({ data: {
      label: 'refunds', organizationId, teamId, slug: `refunds-${randomUUID()}`, visibility: 'private',
      members: { create: { userId: memberId } },
    } })
    const thread = await prisma.thread.create({ data: { channelId: channel.id, title: 'General' } })
    const approval = await prisma.approvalRequest.create({ data: {
      action: 'tool.invoke', channelId: channel.id, continuationToken: randomUUID(),
      expiresAt: new Date(Date.now() + 3_600_000), organizationId, reason: 'Refund order 1182 to Jiří',
      requesterId: randomUUID(), requiredApproverUserId: memberId, status: 'pending', teamId,
    } })
    await prisma.message.create({ data: {
      threadId: thread.id, role: 'assistant', content: 'Approve the refund of order 1182?',
      metadata: { approvalGate: { approvalId: approval.id } },
    } })

    assert.deepEqual(await createApprovalUserAlerts(prisma, {
      approvalId: approval.id, channelId: channel.id, organizationId, requiredApproverUserId: memberId,
    }), [memberId])
    const alert = await prisma.userAlert.findFirstOrThrow({ where: { approvalRequestId: approval.id } })
    // Queued with the row, so no approval commits a bell without its delivery.
    assert.ok(await deliveryJob(prisma, alert.id), 'the row queued its delivery')

    const { frames, sent, senders, realtimeTransport } = recorders()
    const deps = { prisma: withApnsCredential(prisma), encryptionKeyRing: KEY_RING, senders,
      realtimeTransport: realtimeTransport as never, retryDelayMs: () => 0 }
    await handleAttentionDispatch(deps, { alertId: alert.id })

    assert.equal(frames.length, 1)
    assert.deepEqual(frames[0]!.scopes, [{ kind: 'user', organizationId, userId: memberId }])
    assert.equal(frames[0]!.input.event, 'alert.created')
    assert.equal(frames[0]!.input.data.kind, 'approval_requested')
    assert.equal(sent.length, 1)
    const [{ payload }] = sent as [{ payload: PushPayload }]
    assert.equal(payload.title, 'Approval needed')
    assert.equal(payload.body, 'A request is waiting for your approval.')
    assert.equal(payload.data?.url, `/channels/${channel.id}`)
    const wire = JSON.stringify({ payload, frame: frames[0] })
    for (const private_ of ['1182', 'Jiří', 'refund', 'tool.invoke']) {
      assert.equal(wire.includes(private_), false, `the delivery carries "${private_}"`)
    }

    // Redelivered: the same frame, and no second ring.
    await handleAttentionDispatch(deps, { alertId: alert.id })
    assert.equal(sent.length, 1)

    // Answered before the job ran: nothing rings.
    const second = await prisma.approvalRequest.create({ data: {
      action: 'tool.invoke', channelId: channel.id, continuationToken: randomUUID(),
      expiresAt: new Date(Date.now() + 3_600_000), organizationId, reason: 'Second',
      requesterId: randomUUID(), requiredApproverUserId: memberId, status: 'approved', teamId,
    } })
    await createApprovalUserAlerts(prisma, {
      approvalId: second.id, channelId: channel.id, organizationId, requiredApproverUserId: memberId,
    })
    const settled = await prisma.userAlert.findFirstOrThrow({ where: { approvalRequestId: second.id } })
    await handleAttentionDispatch(deps, { alertId: settled.id })
    assert.equal(sent.length, 1)

    await prisma.queueJob.deleteMany({ where: { idempotencyKey: {
      in: [alert.id, settled.id].map(userAlertDeliveryKey) } } })
  })
})

runDatabaseTest('a task that falls due rings its assignee, unless assigned-work pushes are off', async () => {
  await withWorkerMetaChannel(async ({ prisma, organizationId, teamId, memberId }) => {
    await prisma.user.update({ where: { id: memberId }, data: { preferences: { language: 'cs' } } })
    await prisma.deviceToken.create({
      data: { organizationId, userId: memberId, platform: 'ios', token: `apns-${randomUUID()}` },
    })
    const dueTask = (title: string) => prisma.task.create({ data: {
      organizationId, teamId, title, assigneeUserId: memberId, status: 'assigned',
      clientReference: { kind: 'contact', id: randomUUID() }, remindAt: new Date(Date.now() - 60_000),
      reminderGeneration: 1,
    } })
    const task = await dueTask('Call Jiří about the invoice')
    assert.equal(await deliverClientTaskReminder(prisma, { taskId: task.id, generation: 1 }), true)
    const alert = await prisma.userAlert.findFirstOrThrow({ where: { taskId: task.id, kind: 'task_due' } })
    assert.ok(await deliveryJob(prisma, alert.id), 'the row queued its delivery')

    const { frames, sent, senders, realtimeTransport } = recorders()
    const deps = { prisma: withApnsCredential(prisma), encryptionKeyRing: KEY_RING, senders,
      realtimeTransport: realtimeTransport as never, retryDelayMs: () => 0 }
    await handleAttentionDispatch(deps, { alertId: alert.id })
    assert.equal(frames.length, 1)
    assert.equal(sent.length, 1)
    const [{ payload }] = sent as [{ payload: PushPayload }]
    assert.equal(payload.title, 'Termín úkolu')
    assert.equal(payload.data?.url, `/comms/tasks/${task.id}`)
    assert.equal(JSON.stringify(payload).includes('Jiří'), false)

    await prisma.user.update({ where: { id: memberId },
      data: { preferences: { language: 'cs', pushAssignedWork: false } } })
    const quiet = await dueTask('Quiet one')
    await deliverClientTaskReminder(prisma, { taskId: quiet.id, generation: 1 })
    const quietAlert = await prisma.userAlert.findFirstOrThrow({ where: { taskId: quiet.id, kind: 'task_due' } })
    await handleAttentionDispatch(deps, { alertId: quietAlert.id })
    assert.equal(frames.length, 2, 'the bell is still live')
    assert.equal(sent.length, 1, 'but the phone stays quiet')

    await prisma.queueJob.deleteMany({ where: { idempotencyKey: {
      in: [alert.id, quietAlert.id].map(userAlertDeliveryKey) } } })
    await prisma.task.deleteMany({ where: { organizationId } })
  })
})
