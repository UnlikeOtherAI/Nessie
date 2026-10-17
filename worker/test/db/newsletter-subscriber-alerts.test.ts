import assert from 'node:assert/strict'

import { dispatchSubscriberAlerts, materializeSubscriberAlerts,
  materializeSubscriberDigests } from '../../src/control/newsletter/subscriber-alerts.js'
import { NEWSLETTER_ENCRYPTION, withNewsletter, type NewsletterFixture } from './newsletter-fixture.js'
import { runDatabaseTest } from './support.js'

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
  return fixture.prisma.newsletterSubscriberEvent.create({ data: {
    createdAt, organizationId: fixture.organizationId, signupId: signup.id, teamId: fixture.teamId,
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
    const receipts = await fixture.prisma.newsletterSubscriberAlertDelivery.findMany({
      where: { preferenceId: preference.id },
    })
    assert.equal(receipts.length, 1)
    assert.equal(receipts[0]?.eventId, event.id)
    await fixture.prisma.newsletterSubscriberAlertDelivery.update({
      where: { id: receipts[0]!.id }, data: { dueAt: new Date(0) },
    })
    await fixture.prisma.newsletterSubscriberAlertPreference.update({
      where: { id: preference.id }, data: { channel: 'off' },
    })
    await dispatchSubscriberAlerts({ prisma: fixture.prisma, encryptionSecret: NEWSLETTER_ENCRYPTION },
      new Date('2026-10-19T06:00:00Z'))
    assert.equal(await fixture.prisma.message.count({ where: { id: receipts[0]!.id } }), 0)
    assert.equal((await fixture.prisma.newsletterSubscriberAlertDelivery.findUniqueOrThrow({
      where: { id: receipts[0]!.id },
    })).state, 'skipped')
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
    const first = await fixture.prisma.newsletterSubscriberAlertDelivery.findMany({
      where: { preferenceId: preference.id },
    })
    assert.equal(first.length, 1)
    assert.equal(first[0]?.count, 3)
    assert.equal(first[0]?.dueAt.toISOString(), monday.toISOString())
    await materializeSubscriberDigests(fixture.prisma, new Date('2026-10-20T01:00:00Z'))
    assert.equal(await fixture.prisma.newsletterSubscriberAlertDelivery.count({
      where: { preferenceId: preference.id },
    }), 1)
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
    const delivery = await fixture.prisma.newsletterSubscriberAlertDelivery.findFirstOrThrow({
      where: { preferenceId: preference.id },
    })
    await fixture.prisma.newsletterSubscriberAlertDelivery.update({
      where: { id: delivery.id }, data: { dueAt: new Date(0) },
    })
    await fixture.prisma.teamMember.deleteMany({
      where: { teamId: fixture.teamId, userId: fixture.memberId },
    })
    await dispatchSubscriberAlerts({ prisma: fixture.prisma, encryptionSecret: NEWSLETTER_ENCRYPTION },
      new Date('2026-10-19T06:00:00Z'))
    assert.equal(await fixture.prisma.message.count({ where: { id: delivery.id } }), 0)
    assert.equal((await fixture.prisma.newsletterSubscriberAlertDelivery.findUniqueOrThrow({
      where: { id: delivery.id },
    })).state, 'skipped')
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
    const first = await prisma.newsletterSubscriberAlertDelivery.findFirstOrThrow({
      where: { preferenceId: preference.id }, orderBy: { createdAt: 'asc' },
    })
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
    const second = await prisma.newsletterSubscriberAlertDelivery.findFirstOrThrow({
      where: { preferenceId: preference.id, id: { not: first.id } },
    })
    assert.equal(await prisma.message.count({ where: { id: second.id, agentId: assistant.id } }), 1)
    assert.equal(await prisma.queueJob.count({ where: { idempotencyKey: `push:${second.id}` } }), 1)
    await eventFor(fixture, form.id, 'late@example.test', new Date('2026-10-18T11:00:00Z'))
    await materializeSubscriberAlerts(prisma)
    await dispatchSubscriberAlerts({ prisma, encryptionSecret: NEWSLETTER_ENCRYPTION },
      new Date('2026-10-19T13:00:00Z'))
    const late = await prisma.newsletterSubscriberAlertDelivery.findFirstOrThrow({
      where: { preferenceId: preference.id, id: { notIn: [first.id, second.id] } },
    })
    assert.equal(await prisma.message.count({ where: { id: late.id } }), 0)
    assert.equal(late.dueAt.toISOString(), '2026-10-19T23:00:00.000Z',
      'a late worker defers the first message to Tuesday local midnight')
    await prisma.queueJob.deleteMany({ where: { idempotencyKey: { in: [
      `scheduled-message:${first.id}`, `scheduled-message:${second.id}`, `push:${second.id}`,
    ] } } })
  })
})
