import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import type { TestContext } from 'node:test'
import { Prisma, PrismaClient } from '@prisma/client'
import { clearConnectors, registerConnector, sealSecret, type CommunicationsConnector } from '@nessie/comms-connect'
import { normalizeGmailMessage } from '@nessie/comms-google'
import { TriggerEventDispatchJobPayloadSchema } from '@nessie/schemas'
import { executeCommsIncrementalSyncJob, executeCommsInitialSyncJob } from '../../src/control/comms-sync.js'
import { dispatchEventTriggers } from '../../src/control/trigger-events.js'
import { queueTriggerRun } from '../../src/control/trigger-run.js'
import { dispatchPrivateMailboxArrival } from '../../src/control/private-mailbox-arrivals.js'
import { runDatabaseTest } from './support.js'

const SECRET = 'comms-arrival-fixture-secret'

const seed = async (t: TestContext) => {
  const prisma = new PrismaClient()
  const org = await prisma.organization.create({ data: { name: `mail-arrival-${randomUUID()}` } })
  const people = await Promise.all(['owner', 'colleague'].map((name) => prisma.user.create({
    data: { displayName: name, email: `${name}-${org.id}@example.test` },
  })))
  t.after(async () => {
    clearConnectors()
    await prisma.$executeRaw(Prisma.sql`DELETE FROM queue_jobs
      WHERE payload->'actorContext'->'tenant'->>'organizationId' = ${org.id}`)
    await prisma.organization.delete({ where: { id: org.id } })
    await prisma.user.deleteMany({ where: { id: { in: people.map((person) => person.id) } } })
    await prisma.$disconnect()
  })
  const owner = people[0]!
  const colleague = people[1]!
  await prisma.organizationMember.createMany({
    data: people.map((person) => ({ organizationId: org.id, userId: person.id, role: 'member' })),
  })
  const project = await prisma.project.create({ data: { name: 'Mail test', organizationId: org.id } })
  const team = await prisma.team.create({ data: { name: 'Mail team', projectId: project.id } })
  await prisma.teamMember.createMany({ data: people.map((person) => ({ teamId: team.id, userId: person.id })) })
  const connection = await prisma.commsConnection.create({
    data: {
      organizationId: org.id,
      teamId: team.id,
      ownerUserId: owner.id,
      provider: 'google',
      initialSyncCompletedAt: new Date(),
      externalTenantId: owner.email,
      externalUserId: owner.email,
      grantedScopes: ['https://www.googleapis.com/auth/gmail.readonly'],
      credential: { create: {
        accessTokenCiphertext: sealSecret(SECRET, 'fixture-access', 'comms.credential'),
        scopeHash: 'fixture',
      } },
    },
  })
  // A PA is one system-managed blueprint per organisation; each person's
  // private home and saved launch origin supply its effective user.
  const agent = await prisma.agent.create({
    data: {
      name: 'Mail assistant',
      organizationId: org.id,
      agentKind: 'personal_assistant',
      systemManaged: true,
      delegationMode: 'act_as_requesting_user',
      surfacePolicy: 'dm_only',
    },
  })
  const createTrigger = async (userId: string, shared = false) => {
    const channel = await prisma.channel.create({
      data: {
        label: shared ? 'Shared' : 'Assistant',
        organizationId: org.id,
        projectId: project.id,
        teamId: team.id,
        type: shared ? 'standard' : 'dm',
        visibility: shared ? 'public' : 'private',
        ...(shared ? { slug: `shared-${randomUUID()}` }
          : { dmKey: `pa:${org.id}:${userId}:${team.id}`, systemChannelType: 'personal_assistant' }),
        members: { create: { userId } },
      },
    })
    const thread = await prisma.thread.create({ data: { channelId: channel.id } })
    await prisma.agentBinding.create({ data: { agentId: agent.id, channelId: channel.id } })
    const config = {
      createdByUserId: userId,
      launchOrigin: { organizationId: org.id, projectId: project.id, teamId: team.id, userId },
      events: ['comms.email.received'],
    }
    const trigger = await prisma.agentTrigger.create({
      data: { agentId: agent.id, targetChannelId: channel.id, targetThreadId: thread.id, type: 'event', config },
    })
    return { trigger, agent, config, thread, channel }
  }
  const jobs = async () => {
    const rows = await prisma.$queryRaw<Array<{ payload: unknown }>>(Prisma.sql`
      SELECT payload FROM queue_jobs WHERE topic = 'trigger.event.dispatch'
        AND payload->'payload'->>'connectionId' = ${connection.id} ORDER BY enqueued_at`)
    return rows.map((row) => TriggerEventDispatchJobPayloadSchema.parse(row.payload))
  }
  const mail = (id: string, body: string) => normalizeGmailMessage(owner.email, {
    id,
    threadId: `thread-${id}`,
    internalDate: '1780000000000',
    payload: {
      mimeType: 'text/plain',
      headers: [{ name: 'From', value: 'customer@example.test' }, { name: 'Subject', value: 'Printer question' }],
      body: { data: Buffer.from(body).toString('base64url') },
    },
  })
  let events = [mail('historic', 'Older mail')]
  const connector: CommunicationsConnector = {
    provider: 'google',
    connect: async () => { throw new Error('No live provider calls in this fixture') },
    refreshCredentials: async () => { throw new Error('No credential refresh in this fixture') },
    discoverResources: async () => [],
    runInitialSync: async () => ({ events, hasMore: false, checkpoint: { cursor: 'history' } }),
    runIncrementalSync: async () => ({ events, hasMore: false, checkpoint: { cursor: 'incremental' } }),
    processWebhook: async () => [],
    renewSubscriptions: async () => [],
    disconnect: async () => undefined,
  }
  registerConnector('google', () => connector)
  const deps = { prisma, encryptionSecret: SECRET }
  return {
    prisma, org, team, owner, colleague, connection, createTrigger, jobs, mail,
    initial: () => executeCommsInitialSyncJob(deps, { connectionId: connection.id }),
    incremental: () => executeCommsIncrementalSyncJob(deps, { connectionId: connection.id }),
    setEvents: (next: typeof events) => { events = next },
  }
}

runDatabaseTest('Gmail sync announces only newly inserted incremental mail', async (t) => {
  const fixture = await seed(t)
  await fixture.initial()
  assert.deepEqual(await fixture.jobs(), [], 'historical import is inert')
  fixture.setEvents([fixture.mail('new', 'A new question')])
  await fixture.incremental()
  assert.equal((await fixture.jobs()).length, 1)
  const arrivalPayload = (await fixture.jobs())[0]!.payload
  for (const key of ['from', 'fromName', 'subject', 'mailbox', 'contentText', 'contentHtml']) {
    assert.equal(arrivalPayload[key], undefined, `${key} stays at the provider`)
  }
  const receipts = await fixture.prisma.commsEvent.findMany({ where: { connectionId: fixture.connection.id } })
  for (const receipt of receipts) {
    assert.equal(receipt.contentText, null)
    assert.equal(receipt.contentHtml, null)
    assert.equal(receipt.subject, null)
    assert.equal(receipt.senderEmail, null)
    assert.deepEqual(receipt.attachments, [])
  }
  await fixture.incremental()
  assert.equal((await fixture.jobs()).length, 1, 'replay does not announce the same message')
  fixture.setEvents([fixture.mail('new', 'Updated content')])
  await fixture.incremental()
  assert.equal((await fixture.jobs()).length, 1, 'a new stored version is not a new arrival')
})

runDatabaseTest('private IMAP arrivals notify only explicit owner watchers in their captured team', async (t) => {
  const fixture = await seed(t)
  const own = await fixture.createTrigger(fixture.owner.id)
  const foreign = await fixture.createTrigger(fixture.colleague.id)
  const shared = await fixture.createTrigger(fixture.owner.id, true)
  const mailbox = await fixture.prisma.mailboxConnection.create({ data: {
    organizationId: fixture.org.id, ownerUserId: fixture.owner.id, label: 'Business mail',
    address: 'business@example.test', username: 'business@example.test',
    imapHost: 'mail.example.test', imapPort: 993, smtpHost: 'mail.example.test', smtpPort: 465,
  } })
  const arrival = { organizationId: fixture.org.id, accountId: mailbox.id, source: 'mailbox' as const,
    userId: fixture.owner.id, teamId: null, receiptId: randomUUID(), uidFrom: 15, uidUntil: 18, uidValidity: 1 }
  await fixture.prisma.$transaction((tx) => dispatchPrivateMailboxArrival(tx, arrival))
  const queued = () => fixture.prisma.$queryRaw<Array<{ payload: unknown }>>(Prisma.sql`
    SELECT payload FROM queue_jobs WHERE topic = 'trigger.event.dispatch'
      AND payload->'payload'->>'connectionId' = ${mailbox.id}`)
  assert.deepEqual(await queued(), [], 'connecting an account does not opt into notifications')
  for (const target of [own, foreign, shared]) await fixture.prisma.agentTrigger.update({
    where: { id: target.trigger.id }, data: { config: {
      ...target.config, filter: { connectionId: mailbox.id, source: 'mailbox' },
    } },
  })
  await fixture.prisma.$transaction((tx) => dispatchPrivateMailboxArrival(tx, arrival))
  await fixture.prisma.$transaction((tx) => dispatchPrivateMailboxArrival(tx, arrival))
  const rows = await queued()
  assert.equal(rows.length, 1, 'same receipt and captured team coalesce')
  const job = TriggerEventDispatchJobPayloadSchema.parse(rows[0]!.payload)
  assert.equal(job.actorContext.tenant.teamId, fixture.team.id)
  assert.deepEqual(job.payload, { connectionId: mailbox.id, source: 'mailbox', receiptId: arrival.receiptId,
    uidFrom: 15, uidUntil: 18, uidValidity: 1, ownershipRevision: 0 })
  await dispatchEventTriggers(fixture.prisma, job)
  const deliveries = await fixture.prisma.agentTriggerDelivery.findMany({
    where: { triggerId: { in: [own.trigger.id, foreign.trigger.id, shared.trigger.id] } },
  })
  assert.deepEqual(deliveries.map((delivery) => delivery.triggerId), [own.trigger.id])
  await fixture.prisma.mailboxConnection.update({ where: { id: mailbox.id }, data: {
    ownershipRevision: { increment: 2 },
  } })
  await dispatchEventTriggers(fixture.prisma, { ...job, dedupeKey: 'returned-private-mailbox-owner' })
  assert.equal(await fixture.prisma.agentTriggerDelivery.count({ where: { triggerId: own.trigger.id } }), 1,
    'ownership moving away and back cannot revive an old queued arrival')
  await fixture.prisma.mailboxConnection.update({ where: { id: mailbox.id }, data: { status: 'disconnected' } })
  await dispatchEventTriggers(fixture.prisma, { ...job, dedupeKey: 'disconnected-private-mailbox' })
  assert.equal(await fixture.prisma.agentTriggerDelivery.count({ where: { triggerId: own.trigger.id } }), 1)
  await fixture.prisma.$transaction((tx) => dispatchPrivateMailboxArrival(tx, {
    ...arrival, teamId: fixture.team.id, receiptId: randomUUID(),
  }))
  assert.equal((await queued()).length, 1, 'shared mailbox arrivals never infer a personal watcher')
})

runDatabaseTest('arrival delivery stays in its owner home and carries user provenance', async (t) => {
  const fixture = await seed(t)
  const own = await fixture.createTrigger(fixture.owner.id)
  const foreign = await fixture.createTrigger(fixture.colleague.id)
  const shared = await fixture.createTrigger(fixture.owner.id, true)
  fixture.setEvents([fixture.mail('new', 'A private question')])
  await fixture.incremental()
  const job = (await fixture.jobs())[0]!
  await dispatchEventTriggers(fixture.prisma, job)
  const deliveries = await fixture.prisma.agentTriggerDelivery.findMany({
    where: { triggerId: { in: [own.trigger.id, foreign.trigger.id, shared.trigger.id] } },
  })
  assert.deepEqual(deliveries.map((delivery) => delivery.triggerId), [own.trigger.id])
  const message = await fixture.prisma.message.findFirstOrThrow({
    where: { threadId: own.thread.id, role: 'system' },
    include: { basisScopes: true },
  })
  assert.deepEqual(message.basisScopes.map(({ scopeType, scopeId }) => ({ scopeType, scopeId })), [
    { scopeType: 'user', scopeId: fixture.owner.id },
  ])
  await dispatchEventTriggers(fixture.prisma, job)
  assert.equal(await fixture.prisma.agentTriggerDelivery.count({ where: { triggerId: own.trigger.id } }), 1)

  await fixture.prisma.commsConnection.update({ where: { id: fixture.connection.id }, data: { status: 'disconnected' } })
  await queueTriggerRun(fixture.prisma, {
    dedupeKey: 'revoked-source-retry',
    payload: { eventType: job.eventType, ...job.payload },
    source: job.source,
    trigger: {
      agent: own.agent,
      agentId: own.agent.id,
      config: own.config,
      id: own.trigger.id,
      targetChannelId: own.channel.id,
      targetThreadId: own.thread.id,
      type: 'event',
    },
  })
  assert.equal(await fixture.prisma.agentTriggerDelivery.count({ where: { triggerId: own.trigger.id } }), 1,
    'a direct retry cannot bypass the revoked mailbox')
  await fixture.prisma.commsConnection.update({ where: { id: fixture.connection.id }, data: { status: 'active' } })
  await fixture.prisma.organizationMember.updateMany({
    where: { organizationId: fixture.org.id, userId: fixture.owner.id },
    data: { deactivatedAt: new Date() },
  })
  await dispatchEventTriggers(fixture.prisma, { ...job, dedupeKey: 'deactivated-owner' })
  assert.equal(await fixture.prisma.agentTriggerDelivery.count({ where: { triggerId: own.trigger.id } }), 1,
    'queued arrivals recheck owner deactivation')
})
