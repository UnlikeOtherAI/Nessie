import assert from 'node:assert/strict'

import type { OperationReceipt, PrismaClient } from '@prisma/client'
import { OPERATION_RECEIPT_SCOPE } from '@nessie/db'
import { privateAgentHomeKey } from '@nessie/schemas'

import { dispatchSubscriberAlerts, materializeSubscriberAlerts,
  materializeSubscriberDigests } from '../../src/control/newsletter/subscriber-alerts.js'
import { subscriberLocalMinute } from '../../src/control/newsletter/subscriber-alert-time.js'
import { NEWSLETTER_ENCRYPTION, withNewsletter, type NewsletterFixture } from './newsletter-fixture.js'
import { runDatabaseTest } from './support.js'

const toAlertDelivery = (row: OperationReceipt) => {
  const payload = (row.payload && typeof row.payload === 'object' && !Array.isArray(row.payload))
    ? row.payload as Record<string, unknown>
    : {}
  return {
    id: row.id ?? '',
    scopeId: row.scopeId,
    operationKey: row.operationKey,
    eventId: typeof payload.eventId === 'string' ? payload.eventId : null,
    count: typeof payload.count === 'number' ? payload.count : 0,
    dueAt: row.expiresAt ?? row.createdAt,
    state: row.status ?? 'pending',
  }
}

const findAlertDeliveries = async (prisma: PrismaClient, preferenceId: string) => {
  const rows = await prisma.operationReceipt.findMany({
    where: {
      scopeKind: OPERATION_RECEIPT_SCOPE.NEWSLETTER_SUBSCRIBER_ALERT_DELIVERY,
      scopeId: preferenceId,
    },
    orderBy: { createdAt: 'asc' },
  })
  return rows.map(toAlertDelivery)
}

const findAlertDeliveryByEvent = async (prisma: PrismaClient, preferenceId: string, eventId: string) => {
  const row = await prisma.operationReceipt.findUniqueOrThrow({
    where: {
      scopeKind_scopeId_operationKey: {
        scopeKind: OPERATION_RECEIPT_SCOPE.NEWSLETTER_SUBSCRIBER_ALERT_DELIVERY,
        scopeId: preferenceId,
        operationKey: `event:${eventId}`,
      },
    },
  })
  return toAlertDelivery(row)
}

const findAlertDeliveryById = async (prisma: PrismaClient, id: string) => {
  const row = await prisma.operationReceipt.findFirstOrThrow({
    where: {
      scopeKind: OPERATION_RECEIPT_SCOPE.NEWSLETTER_SUBSCRIBER_ALERT_DELIVERY,
      id,
    },
  })
  return toAlertDelivery(row)
}

const updateAlertDeliveryDueAt = async (prisma: PrismaClient, id: string, dueAt: Date) => {
  await prisma.operationReceipt.updateMany({
    where: {
      scopeKind: OPERATION_RECEIPT_SCOPE.NEWSLETTER_SUBSCRIBER_ALERT_DELIVERY,
      id,
    },
    data: { expiresAt: dueAt },
  })
}

const formFor = async (fixture: NewsletterFixture) => fixture.prisma.newsletterSignupForm.create({
  data: {
    fields: [], listId: fixture.listId, name: 'Footer', organizationId: fixture.organizationId,
    senderConnectionId: fixture.mailboxId, teamId: fixture.teamId, title: 'News',
  },
})

const eventFor = async (fixture: NewsletterFixture, formId: string, email: string, createdAt: Date) => {
  const signup = await fixture.prisma.newsletterSignup.create({ data: {
    addedAt: createdAt, confirmedAt: createdAt, createdAt, email, formId,
    organizationId: fixture.organizationId, state: 'added', teamId: fixture.teamId,
  } })
  return fixture.prisma.operationReceipt.create({ data: {
    scopeKind: 'newsletter_subscriber_event',
    scopeId: fixture.teamId,
    operationKey: `signup:${signup.id}`,
    organizationId: fixture.organizationId,
    status: 'pending',
    createdAt,
    payload: {
      organizationId: fixture.organizationId,
      teamId: fixture.teamId,
      signupId: signup.id,
      contactSubmissionId: null,
    },
  } })
}

runDatabaseTest('concurrent sweeps materialize one receipt; opt-out suppresses a due delivery', async () => {
  await withNewsletter(async (fixture) => {
    const form = await formFor(fixture)
    const event = await eventFor(fixture, form.id, 'new-subscriber@example.test', new Date())
    const preference = await fixture.prisma.newsletterSubscriberAlertPreference.create({ data: {
      channel: 'notification', cadence: 'immediate', digestThrough: new Date(0),
      organizationId: fixture.organizationId, startedAt: new Date(0),
      teamId: fixture.teamId, timezone: 'Europe/London', userId: fixture.memberId,
    } })
    await Promise.all([materializeSubscriberAlerts(fixture.prisma), materializeSubscriberAlerts(fixture.prisma)])
    const receipts = await findAlertDeliveries(fixture.prisma, preference.id)
    assert.equal(receipts.length, 1)
    assert.equal(receipts[0]?.eventId, event.id)
    await updateAlertDeliveryDueAt(fixture.prisma, receipts[0]!.id, new Date(0))
    await fixture.prisma.newsletterSubscriberAlertPreference.update({
      where: { id: preference.id }, data: { channel: 'off' },
    })
    await dispatchSubscriberAlerts({ prisma: fixture.prisma, encryptionSecret: NEWSLETTER_ENCRYPTION },
      new Date('2026-10-19T06:00:00Z'))
    assert.equal(await fixture.prisma.message.count({ where: { id: receipts[0]!.id } }), 0)
    assert.equal((await findAlertDeliveryById(fixture.prisma, receipts[0]!.id)).state, 'skipped')
  })
})

runDatabaseTest('a weekday subscriber before 07:00 is due immediately while activity can be checked', async () => {
  await withNewsletter(async (fixture) => {
    const form = await formFor(fixture)
    const joinedAt = new Date('2026-10-19T02:00:00Z') // Monday 03:00 London
    const event = await eventFor(fixture, form.id, 'awake@example.test', joinedAt)
    const preference = await fixture.prisma.newsletterSubscriberAlertPreference.create({ data: {
      channel: 'notification', cadence: 'immediate', digestThrough: new Date(0),
      organizationId: fixture.organizationId, startedAt: new Date(0),
      teamId: fixture.teamId, timezone: 'Europe/London', userId: fixture.memberId,
    } })
    await materializeSubscriberAlerts(fixture.prisma)
    const receipt = await findAlertDeliveryByEvent(fixture.prisma, preference.id, event.id)
    assert.equal(receipt.dueAt.toISOString(), joinedAt.toISOString())
  })
})

runDatabaseTest('Monday daily digest folds Friday through Sunday and skips an empty next window', async () => {
  await withNewsletter(async (fixture) => {
    const form = await formFor(fixture)
    const friday = new Date('2026-10-16T10:00:00Z')
    const saturday = new Date('2026-10-17T10:00:00Z')
    const sunday = new Date('2026-10-18T10:00:00Z')
    await Promise.all([friday, saturday, sunday].map((at, index) =>
      eventFor(fixture, form.id, `member-${index}@example.test`, at)))
    const monday = new Date('2026-10-18T23:00:00Z') // local Monday 00:00
    const preference = await fixture.prisma.newsletterSubscriberAlertPreference.create({ data: {
      channel: 'notification', cadence: 'daily', digestThrough: new Date('2026-10-16T00:00:00Z'),
      nextDigestAt: monday, organizationId: fixture.organizationId,
      startedAt: new Date('2026-10-15T00:00:00Z'), teamId: fixture.teamId,
      timezone: 'Europe/London', userId: fixture.memberId,
    } })
    await materializeSubscriberDigests(fixture.prisma, new Date('2026-10-19T00:00:00Z'))
    const first = await findAlertDeliveries(fixture.prisma, preference.id)
    assert.equal(first.length, 1)
    assert.equal(first[0]?.count, 3)
    assert.equal(first[0]?.dueAt.toISOString(), monday.toISOString())
    await materializeSubscriberDigests(fixture.prisma, new Date('2026-10-20T01:00:00Z'))
    assert.equal((await findAlertDeliveries(fixture.prisma, preference.id)).length, 1)

  })
})

runDatabaseTest('Monday weekly digest includes Friday and the full weekend once', async () => {
  await withNewsletter(async (fixture) => {
    const form = await formFor(fixture)
    for (const [index, day] of ['2026-10-16', '2026-10-17', '2026-10-18'].entries()) {
      await eventFor(fixture, form.id, `weekly-${index}@example.test`, new Date(`${day}T10:00:00Z`))
    }
    const monday = new Date('2026-10-18T23:00:00Z')
    const preference = await fixture.prisma.newsletterSubscriberAlertPreference.create({ data: {
      channel: 'notification', cadence: 'weekly', digestThrough: new Date('2026-10-16T00:00:00Z'),
      nextDigestAt: monday, organizationId: fixture.organizationId,
      startedAt: new Date('2026-10-15T00:00:00Z'), teamId: fixture.teamId,
      timezone: 'Europe/London', userId: fixture.memberId,
    } })
    await materializeSubscriberDigests(fixture.prisma, new Date('2026-10-19T00:00:00Z'))
    const receipt = (await findAlertDeliveries(fixture.prisma, preference.id))[0]!
    assert.equal(receipt.count, 3)
    assert.equal(receipt.dueAt.toISOString(), monday.toISOString())
    await materializeSubscriberDigests(fixture.prisma, new Date('2026-10-20T00:00:00Z'))
    assert.equal((await findAlertDeliveries(fixture.prisma, preference.id)).length, 1, 'the same Monday digest is not repeated')
  })
})

runDatabaseTest('team membership revoked before due prevents a subscriber message', async () => {
  await withNewsletter(async (fixture) => {
    const form = await formFor(fixture)
    await eventFor(fixture, form.id, 'revoked@example.test', new Date())
    const preference = await fixture.prisma.newsletterSubscriberAlertPreference.create({ data: {
      channel: 'notification', cadence: 'immediate', digestThrough: new Date(0),
      organizationId: fixture.organizationId, startedAt: new Date(0),
      teamId: fixture.teamId, timezone: 'Europe/London', userId: fixture.memberId,
    } })
    await materializeSubscriberAlerts(fixture.prisma)
    const delivery = (await findAlertDeliveries(fixture.prisma, preference.id))[0]!
    await updateAlertDeliveryDueAt(fixture.prisma, delivery.id, new Date(0))
    await fixture.prisma.teamMember.deleteMany({
      where: { teamId: fixture.teamId, userId: fixture.memberId },
    })
    await dispatchSubscriberAlerts({ prisma: fixture.prisma, encryptionSecret: NEWSLETTER_ENCRYPTION },
      new Date('2026-10-19T06:00:00Z'))
    assert.equal(await fixture.prisma.message.count({ where: { id: delivery.id } }), 0)
    assert.equal((await findAlertDeliveryById(fixture.prisma, delivery.id)).state, 'skipped')
  })
})

runDatabaseTest('an active member receives a quiet PA message overnight; an offline member gets a 07:00 push', async () => {
  await withNewsletter(async (fixture) => {
    const prisma = fixture.prisma
    const form = await formFor(fixture)
    const assistant = await prisma.agent.create({ data: {
      agentKind: 'personal_assistant', delegationMode: 'act_as_requesting_user',
      name: 'Personal Assistant', organizationId: fixture.organizationId,
      surfacePolicy: 'dm_only', systemManaged: true,
    } })
    const preference = await prisma.newsletterSubscriberAlertPreference.create({ data: {
      channel: 'notification', cadence: 'immediate', digestThrough: new Date(0),
      organizationId: fixture.organizationId, startedAt: new Date(0),
      teamId: fixture.teamId, timezone: 'Europe/London', userId: fixture.memberId,
    } })
    const monday = new Date('2026-10-19T04:00:00Z') // 05:00 London
    await eventFor(fixture, form.id, 'overnight@example.test', new Date('2026-10-16T10:00:00Z'))
    await materializeSubscriberAlerts(prisma)
    await prisma.userPresence.create({ data: {
      organizationId: fixture.organizationId, userId: fixture.memberId,
      lastSeenAt: monday, lastActiveAt: monday,
    } })
    await Promise.all([
      dispatchSubscriberAlerts({ prisma, encryptionSecret: NEWSLETTER_ENCRYPTION }, monday),
      dispatchSubscriberAlerts({ prisma, encryptionSecret: NEWSLETTER_ENCRYPTION }, monday),
    ])
    const first = (await findAlertDeliveries(prisma, preference.id))[0]!
    const overnight = await prisma.message.findUniqueOrThrow({ where: { id: first.id },
      include: { basisScopes: true, thread: { include: { channel: true } } },
    })
    assert.equal(overnight.agentId, assistant.id)
    assert.equal(overnight.role, 'assistant')
    assert.equal(overnight.thread.channel.systemChannelType, 'personal_assistant')
    assert.equal(overnight.basisScopes.length, 1)
    assert.equal(await prisma.queueJob.count({ where: { idempotencyKey: `push:${first.id}` } }), 0)

    await eventFor(fixture, form.id, 'morning@example.test', new Date('2026-10-18T10:00:00Z'))
    await materializeSubscriberAlerts(prisma)
    await prisma.userPresence.update({ where: { userId: fixture.memberId },
      data: { lastSeenAt: new Date('2026-10-18T10:00:00Z'), lastActiveAt: new Date('2026-10-18T10:00:00Z') } })
    await dispatchSubscriberAlerts({ prisma, encryptionSecret: NEWSLETTER_ENCRYPTION },
      new Date('2026-10-19T04:30:00Z'))
    assert.equal(await prisma.message.count({ where: { agentId: assistant.id } }), 1,
      'a sleeping member receives no second message before 07:00')
    const seven = new Date('2026-10-19T06:00:00Z')
    await dispatchSubscriberAlerts({ prisma, encryptionSecret: NEWSLETTER_ENCRYPTION }, seven)
    const second = (await findAlertDeliveries(prisma, preference.id)).find((row) => row.id !== first.id)!
    assert.equal(await prisma.message.count({ where: { id: second.id, agentId: assistant.id } }), 1)
    assert.equal(await prisma.queueJob.count({ where: { idempotencyKey: `push:${second.id}` } }), 1)
    await eventFor(fixture, form.id, 'late@example.test', new Date('2026-10-18T11:00:00Z'))
    await materializeSubscriberAlerts(prisma)
    await dispatchSubscriberAlerts({ prisma, encryptionSecret: NEWSLETTER_ENCRYPTION },
      new Date('2026-10-19T13:00:00Z'))
    const late = (await findAlertDeliveries(prisma, preference.id)).find((row) => row.id !== first.id && row.id !== second.id)!
    assert.equal(await prisma.message.count({ where: { id: late.id } }), 0)
    assert.equal(late.dueAt.toISOString(), '2026-10-19T23:00:00.000Z',
      'a late worker defers the first message to Tuesday local midnight')
    await prisma.queueJob.deleteMany({ where: { idempotencyKey: { in: [
      `scheduled-message:${first.id}`, `scheduled-message:${second.id}`, `push:${second.id}`,
    ] } } })
  })
})

runDatabaseTest('a selected team or private agent writes only in the recipient DM; revocation skips delivery', async () => {
  await withNewsletter(async (fixture) => {
    const { prisma } = fixture
    const form = await formFor(fixture)
    const team = await prisma.team.findUniqueOrThrow({ where: { id: fixture.teamId },
      select: { projectId: true } })
    const shared = await prisma.agent.create({ data: {
      name: 'Newsletter specialist', organizationId: fixture.organizationId,
      ownerUserId: fixture.memberId, projectId: team.projectId,
      teamId: fixture.teamId, visibility: 'team',
    } })
    const preference = await prisma.newsletterSubscriberAlertPreference.create({ data: {
      agentId: shared.id, channel: 'notification', cadence: 'immediate', digestThrough: new Date(0),
      organizationId: fixture.organizationId, startedAt: new Date(0),
      teamId: fixture.teamId, timezone: 'Europe/London', userId: fixture.memberId,
    } })
    const firstEvent = await eventFor(fixture, form.id, 'shared@example.test',
      new Date('2026-10-16T10:00:00Z'))
    await materializeSubscriberAlerts(prisma)
    const seven = new Date('2026-10-19T06:00:00Z')
    await dispatchSubscriberAlerts({ prisma, encryptionSecret: NEWSLETTER_ENCRYPTION }, seven)
    const sharedReceipt = await findAlertDeliveryByEvent(prisma, preference.id, firstEvent.id)
    const sharedMessage = await prisma.message.findUniqueOrThrow({ where: { id: sharedReceipt.id },
      include: { thread: { include: { channel: { include: { members: true } } } } },
    })
    assert.equal(sharedMessage.agentId, shared.id)
    assert.equal(sharedMessage.thread.channel.visibility, 'private')
    assert.deepEqual(sharedMessage.thread.channel.members.map((member) => member.userId), [fixture.memberId])

    const privateAgent = await prisma.agent.create({ data: {
      name: 'My agent', organizationId: fixture.organizationId,
      ownerUserId: fixture.memberId, projectId: team.projectId,
      teamId: fixture.teamId, visibility: 'private',
    } })
    const privateHome = await prisma.channel.create({ data: {
      dmKey: privateAgentHomeKey({ agentId: privateAgent.id,
        organizationId: fixture.organizationId, ownerUserId: fixture.memberId }),
      label: 'My agent', organizationId: fixture.organizationId, projectId: team.projectId,
      teamId: fixture.teamId, type: 'dm', visibility: 'private',
      members: { create: { userId: fixture.memberId, role: 'owner' } },
    } })
    await prisma.agentBinding.create({ data: { agentId: privateAgent.id, channelId: privateHome.id } })
    await prisma.newsletterSubscriberAlertPreference.update({ where: { id: preference.id },
      data: { agentId: privateAgent.id } })
    const privateEvent = await eventFor(fixture, form.id, 'private@example.test',
      new Date('2026-10-18T10:00:00Z'))
    await materializeSubscriberAlerts(prisma)
    await dispatchSubscriberAlerts({ prisma, encryptionSecret: NEWSLETTER_ENCRYPTION }, seven)
    const privateReceipt = await findAlertDeliveryByEvent(prisma, preference.id, privateEvent.id)
    const privateMessage = await prisma.message.findUniqueOrThrow({ where: { id: privateReceipt.id },
      include: { thread: true },
    })
    assert.equal(privateMessage.agentId, privateAgent.id)
    assert.equal(privateMessage.thread.channelId, privateHome.id)

    await prisma.agent.update({ where: { id: privateAgent.id }, data: { deletedAt: new Date() } })
    const revokedEvent = await eventFor(fixture, form.id, 'revoked-agent@example.test',
      new Date('2026-10-18T11:00:00Z'))
    await materializeSubscriberAlerts(prisma)
    await dispatchSubscriberAlerts({ prisma, encryptionSecret: NEWSLETTER_ENCRYPTION }, seven)
    const revoked = await findAlertDeliveryByEvent(prisma, preference.id, revokedEvent.id)
    assert.equal(revoked.state, 'skipped')
    assert.equal(await prisma.message.count({ where: { id: revoked.id } }), 0)
    await prisma.queueJob.deleteMany({ where: { idempotencyKey: { in: [
      `scheduled-message:${sharedReceipt.id}`, `scheduled-message:${privateReceipt.id}`,
      `push:${sharedReceipt.id}`, `push:${privateReceipt.id}`,
    ] } } })
  })
})

runDatabaseTest('email uses a same-team fallback sender, waits without one, and sends once per batch', async () => {
  await withNewsletter(async (fixture) => {
    const form = await formFor(fixture)
    const preference = await fixture.prisma.newsletterSubscriberAlertPreference.create({ data: {
      channel: 'email', cadence: 'immediate', digestThrough: new Date(0),
      organizationId: fixture.organizationId, startedAt: new Date(0),
      teamId: fixture.teamId, timezone: 'Europe/London', userId: fixture.memberId,
    } })
    const notificationMember = await fixture.prisma.user.create({ data: {
      email: `subscriber-lane-${fixture.organizationId}@example.test`, displayName: 'Lane observer',
    } })
    await fixture.prisma.organizationMember.create({ data: {
      organizationId: fixture.organizationId, userId: notificationMember.id, role: 'member',
    } })
    await fixture.prisma.teamMember.create({ data: {
      teamId: fixture.teamId, userId: notificationMember.id,
    } })
    const notificationPreference = await fixture.prisma.newsletterSubscriberAlertPreference.create({ data: {
      channel: 'notification', cadence: 'immediate', digestThrough: new Date(0),
      organizationId: fixture.organizationId, startedAt: new Date(0),
      teamId: fixture.teamId, timezone: 'Europe/London', userId: notificationMember.id,
    } })
    const event = await eventFor(fixture, form.id, 'batch@example.test',
      new Date('2026-10-16T10:00:00Z'))
    await materializeSubscriberAlerts(fixture.prisma)
    const delivery = await findAlertDeliveryByEvent(fixture.prisma, preference.id, event.id)
    await fixture.prisma.newsletterSignupForm.update({ where: { id: form.id },
      data: { senderConnectionId: null } })
    const local = subscriberLocalMinute(delivery.dueAt, 'Europe/London')
    assert.ok(local.hour >= 1 && local.hour < 4)
    assert.equal(local.minute % 5, 0)
    const recipients: string[] = []
    const senders: string[] = []
    let at = delivery.dueAt
    const deps = { prisma: fixture.prisma, encryptionSecret: NEWSLETTER_ENCRYPTION,
      clock: () => at,
      deliver: async (sender: { connection: { id: string } }, message: { to: string[] }) => {
        recipients.push(message.to[0] ?? '')
        senders.push(sender.connection.id)
      },
    }
    await dispatchSubscriberAlerts(deps, delivery.dueAt, 'email')
    await dispatchSubscriberAlerts(deps, delivery.dueAt, 'email')
    assert.equal((await findAlertDeliveryByEvent(fixture.prisma, notificationPreference.id, event.id)).state, 'pending', 'SMTP work does not claim notification receipts')
    const member = await fixture.prisma.user.findUniqueOrThrow({
      where: { id: fixture.memberId }, select: { email: true },
    })
    assert.deepEqual(recipients, [member.email])
    assert.equal((await findAlertDeliveryById(fixture.prisma, delivery.id)).state, 'sent')

    const secondEvent = await eventFor(fixture, form.id, 'recovered@example.test',
      new Date('2026-10-16T10:01:00Z'))
    await materializeSubscriberAlerts(fixture.prisma)
    const second = await findAlertDeliveryByEvent(fixture.prisma, preference.id, secondEvent.id)
    await fixture.prisma.mailboxConnection.update({ where: { id: fixture.mailboxId },
      data: { status: 'disabled' } })
    at = second.dueAt
    await dispatchSubscriberAlerts(deps, at, 'email')
    const waiting = await findAlertDeliveryById(fixture.prisma, second.id)
    assert.equal(waiting.state, 'pending')
    assert.ok(waiting.dueAt > second.dueAt)
    assert.equal(recipients.length, 1)
    await fixture.prisma.mailboxConnection.update({ where: { id: fixture.mailboxId },
      data: { status: 'active' } })
    at = waiting.dueAt
    await dispatchSubscriberAlerts(deps, at, 'email')
    assert.deepEqual(recipients, [member.email, member.email])
    assert.equal((await findAlertDeliveryById(fixture.prisma, second.id)).state, 'sent')

    const original = await fixture.prisma.mailboxConnection.findUniqueOrThrow({
      where: { id: fixture.mailboxId },
    })
    const fallback = await fixture.prisma.mailboxConnection.create({ data: {
      address: 'fallback@example.test', imapHost: original.imapHost, imapPort: original.imapPort,
      label: 'Fallback', organizationId: fixture.organizationId,
      smtpHost: original.smtpHost, smtpPort: original.smtpPort,
      teamId: fixture.teamId, username: 'fallback@example.test',
      credentialKeyVersion: original.credentialKeyVersion,
      credentialSecretCiphertext: original.credentialSecretCiphertext,
    } })
    await fixture.prisma.newsletterSignupForm.update({ where: { id: form.id },
      data: { senderConnectionId: fixture.mailboxId } })
    await fixture.prisma.mailboxConnection.update({
      where: { id: fixture.mailboxId }, data: { credentialSecretCiphertext: 'invalid-envelope' },
    })
    const thirdEvent = await eventFor(fixture, form.id, 'broken-source@example.test',
      new Date('2026-10-16T10:02:00Z'))
    await materializeSubscriberAlerts(fixture.prisma)
    const third = await findAlertDeliveryByEvent(fixture.prisma, preference.id, thirdEvent.id)
    at = third.dueAt
    await dispatchSubscriberAlerts(deps, at, 'email')
    assert.deepEqual(recipients, [member.email, member.email, member.email])
    assert.deepEqual(senders, [fixture.mailboxId, fixture.mailboxId, fallback.id],
      'an unreadable source mailbox falls back only within the same team')
    await fixture.prisma.user.delete({ where: { id: notificationMember.id } })
  })
})
