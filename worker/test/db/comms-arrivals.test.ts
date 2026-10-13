import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import type { TestContext } from 'node:test'
import { Prisma, PrismaClient } from '@prisma/client'
import { clearConnectors, registerConnector, sealSecret, type CommunicationsConnector } from '@nessie/comms-connect'
import { createGoogleConnector, normalizeGmailMessage } from '@nessie/comms-google'
import { TriggerEventDispatchJobPayloadSchema } from '@nessie/schemas'
import { executeCommsIncrementalSyncJob, executeCommsInitialSyncJob } from '../../src/control/comms-sync.js'
import { dispatchEventTriggers } from '../../src/control/trigger-events.js'
import { queueTriggerRun } from '../../src/control/trigger-run.js'
import { reattemptTriggerDelivery } from '../../src/control/trigger-retry-dispatch.js'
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
    initial: async () => {
      const resource = await prisma.commsResource.create({ data: {
        connectionId: connection.id, resourceType: 'label', externalId: 'INBOX',
      } })
      return executeCommsInitialSyncJob(deps, { connectionId: connection.id, resourceId: resource.id })
    },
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

runDatabaseTest('native setup before watch establishes a baseline without enumerating old Gmail', async (t) => {
  const fixture = await seed(t)
  await fixture.prisma.commsConnection.update({ where: { id: fixture.connection.id },
    data: { initialSyncCompletedAt: null } })
  let changed = false
  let profileCalls = 0
  let historyCalls = 0
  registerConnector('google', () => createGoogleConnector({
    clientId: 'fixture', pubsubTopic: '', fetch: async (url) => {
      let body: unknown
      if (url.endsWith('/profile')) { profileCalls += 1; body = { historyId: '100' } }
      else if (url.includes('/history?')) {
        historyCalls += 1
        assert.equal(new URL(url).searchParams.get('startHistoryId'), changed ? '110' : '100')
        body = changed ? { historyId: '110', history: [] } : {
          historyId: '110', history: [{ messagesAdded: [{ message: { id: 'new', threadId: 'thread-new' } }] }],
        }
      } else if (url.endsWith('/messages/new?format=full')) body = {
        id: 'new', threadId: 'thread-new', internalDate: String(Date.now()),
        payload: { headers: [], mimeType: 'text/plain', body: { data: 'bmV3' } },
      }
      else throw new Error(`Unexpected provider operation: ${new URL(url).pathname}`)
      return { ok: true, status: 200, json: async () => body, text: async () => JSON.stringify(body) }
    },
  }))
  // Legacy initial queue jobs and the first reconciliation use this same path.
  await executeCommsInitialSyncJob({ prisma: fixture.prisma, encryptionSecret: SECRET },
    { connectionId: fixture.connection.id })
  assert.equal(profileCalls, 1)
  assert.equal(historyCalls, 0)
  assert.deepEqual(await fixture.jobs(), [])
  assert.equal(await fixture.prisma.commsEvent.count({ where: { connectionId: fixture.connection.id } }), 0)
  assert.ok((await fixture.prisma.commsConnection.findUniqueOrThrow({ where: { id: fixture.connection.id } }))
    .initialSyncCompletedAt)
  await fixture.incremental()
  assert.equal((await fixture.jobs()).length, 1, 'new mail after the baseline is announced')
  changed = true
  await fixture.incremental()
  assert.equal((await fixture.jobs()).length, 1)
})

for (const status of ['pending', 'running', 'failed'] as const) {
  runDatabaseTest(`implicit ${status} Gmail history recovers the same row using a watch or saved history baseline`, async (t) => {
    const fixture = await seed(t)
    await fixture.prisma.commsConnection.update({ where: { id: fixture.connection.id },
      data: { initialSyncCompletedAt: null } })
    const savedCursor = status === 'running' ? JSON.stringify({ historyId: '100', pageToken: 'old-list-page' }) : null
    const existing = await fixture.prisma.commsSyncJob.create({ data: {
      connectionId: fixture.connection.id, phase: 'history', status, cursor: savedCursor,
      retryCount: 3, lastError: 'users.messages.list failed with status403 (Quota exceeded)',
    } })
    const explicit = await fixture.prisma.commsResource.create({ data: {
      connectionId: fixture.connection.id, resourceType: 'label', externalId: 'resource-import',
    } })
    const history = await fixture.prisma.commsSyncJob.create({ data: {
      connectionId: fixture.connection.id, resourceId: explicit.id, phase: 'history', status: 'pending',
    } })
    await fixture.prisma.commsSubscription.create({ data: {
      connectionId: fixture.connection.id, provider: 'google', externalSubscriptionId: `watch-${fixture.connection.id}`,
      clientState: '100', status: 'active', expiresAt: new Date(Date.now() + 86_400_000),
    } })
    registerConnector('google', () => createGoogleConnector({
      clientId: 'fixture', pubsubTopic: '', fetch: async (url) => {
        assert.equal(new URL(url).pathname.endsWith('/history'), true, 'no profile/list/content backfill')
        assert.equal(new URL(url).searchParams.get('startHistoryId'), '100')
        assert.equal(new URL(url).searchParams.has('pageToken'), false, 'list pagination is not history pagination')
        const body = { historyId: '110', history: [] }
        return { ok: true, status: 200, json: async () => body, text: async () => JSON.stringify(body) }
      },
    }))
    await executeCommsIncrementalSyncJob({ prisma: fixture.prisma, encryptionSecret: SECRET },
      { connectionId: fixture.connection.id, reconcile: true })
    const recovered = await fixture.prisma.commsSyncJob.findUniqueOrThrow({ where: { id: existing.id } })
    assert.equal(recovered.phase, 'incremental')
    assert.equal(recovered.status, 'completed')
    assert.equal(recovered.lastError, null)
    assert.equal(recovered.retryCount, 3)
    assert.equal(JSON.parse(recovered.cursor!).historyId, '110')
    assert.deepEqual(await fixture.prisma.commsSyncJob.findUnique({ where: { id: history.id } }), history,
      'a resource-scoped explicit import is unchanged')
    assert.deepEqual(await fixture.jobs(), [])
    const connection = await fixture.prisma.commsConnection.findUniqueOrThrow({ where: { id: fixture.connection.id } })
    assert.ok(connection.initialSyncCompletedAt)
    assert.ok(connection.lastMailReconciledAt)
  })
}

runDatabaseTest('expired native Gmail cursor rebaselines the same job without an old-mail import', async (t) => {
  const fixture = await seed(t)
  const job = await fixture.prisma.commsSyncJob.create({ data: {
    connectionId: fixture.connection.id, phase: 'incremental', cursor: JSON.stringify({ historyId: '1' }),
  } })
  let profileCalls = 0
  registerConnector('google', () => createGoogleConnector({
    clientId: 'fixture', pubsubTopic: '', fetch: async (url) => {
      const expired = url.includes('/history?')
      if (!expired) {
        assert.ok(url.endsWith('/profile'))
        profileCalls += 1
      }
      const body = expired ? {} : { historyId: '500' }
      return { ok: !expired, status: expired ? 404 : 200, json: async () => body,
        text: async () => JSON.stringify(body) }
    },
  }))
  await fixture.incremental()
  const reset = await fixture.prisma.commsSyncJob.findUniqueOrThrow({ where: { id: job.id } })
  assert.equal(reset.phase, 'incremental')
  assert.equal(reset.status, 'pending')
  assert.equal(reset.cursor, null)
  await fixture.incremental()
  const complete = await fixture.prisma.commsSyncJob.findUniqueOrThrow({ where: { id: job.id } })
  assert.equal(complete.status, 'completed')
  assert.equal(JSON.parse(complete.cursor!).historyId, '500')
  assert.equal(profileCalls, 1)
  assert.deepEqual(await fixture.jobs(), [])
})

runDatabaseTest('Gmail expiry recovers missed arrivals once through a bounded window and resumes history', async (t) => {
  const fixture = await seed(t)
  const lastSync = Date.now() - 60_000
  const baseline = lastSync - 3_600_000
  fixture.setEvents([{ ...fixture.mail('overlap', 'Previously received'), occurredAt: new Date(lastSync - 1).toISOString() }])
  await fixture.incremental()
  await fixture.prisma.commsConnection.update({ where: { id: fixture.connection.id }, data: {
    lastSuccessfulSyncAt: new Date(lastSync), initialSyncCompletedAt: new Date(baseline),
  } })
  const job = await fixture.prisma.commsSyncJob.create({ data: {
    connectionId: fixture.connection.id, phase: 'incremental', cursor: JSON.stringify({ historyId: '1' }),
  } })
  let listCalls = 0
  let caughtUp = false
  registerConnector('google', () => createGoogleConnector({
    clientId: 'fixture', pubsubTopic: '', fetch: async (url) => {
      const request = new URL(url)
      let body: unknown
      if (url.includes('/history?') && request.searchParams.get('startHistoryId') === '1') {
        return { ok: false, status: 404, json: async () => ({}), text: async () => '{}' }
      }
      if (url.endsWith('/profile')) body = { historyId: '500' }
      else if (request.pathname.endsWith('/messages')) {
        listCalls += 1
        assert.equal(request.searchParams.get('q'), `after:${Math.floor(baseline / 1000) - 1}`)
        body = { messages: [{ id: 'overlap' }, { id: 'missed' }, { id: 'before-monitoring' }] }
      } else if (url.includes('/history?')) {
        assert.equal(request.searchParams.get('startHistoryId'), caughtUp ? '600' : '500')
        body = { historyId: '600', history: [{ messagesAdded: [{ message: { id: 'during-scan' } }] }] }
        caughtUp = true
      } else if (request.pathname.includes('/messages/')) {
        const id = request.pathname.split('/').at(-1)!
        const received = id === 'before-monitoring' ? baseline - 1 : id === 'overlap' ? lastSync - 1 : lastSync + 1
        body = { id, threadId: `thread-${id}`, internalDate: String(received), payload: { headers: [] } }
      } else throw new Error(`Unexpected provider operation: ${request.pathname}`)
      return { ok: true, status: 200, json: async () => body, text: async () => JSON.stringify(body) }
    },
  }))
  await fixture.incremental()
  const reset = await fixture.prisma.commsSyncJob.findUniqueOrThrow({ where: { id: job.id } })
  assert.equal(JSON.parse(reset.cursor!).kind, 'recovery')
  await fixture.incremental()
  assert.equal(listCalls, 1)
  assert.equal((await fixture.jobs()).length, 3, 'previous + missed + mail arriving during recovery')
  assert.equal(await fixture.prisma.commsEvent.count({ where: {
    connectionId: fixture.connection.id, messageId: 'before-monitoring',
  } }), 0, 'old provider records cannot be announced even if returned outside the query')
  const complete = await fixture.prisma.commsSyncJob.findUniqueOrThrow({ where: { id: job.id } })
  assert.equal(complete.status, 'completed')
  assert.deepEqual(JSON.parse(complete.cursor!), { historyId: '600' })
  await fixture.incremental()
  assert.equal(listCalls, 1, 'ordinary sync now uses history instead of repeating the recovery scan')
  assert.equal((await fixture.jobs()).length, 3)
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
      ...target.config, prompt: 'Process every arriving business email and notify me.',
      filter: { connectionId: mailbox.id, source: 'mailbox' },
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
  const kickoff = await fixture.prisma.message.findFirstOrThrow({
    where: { threadId: own.thread.id, role: 'system' }, include: { basisScopes: true },
  })
  assert.ok(kickoff.content.includes('Process every arriving business email and notify me.'))
  for (const part of [`"connectionId":"${mailbox.id}"`, '"uidFrom":15', '"uidUntil":18', '"uidValidity":1']) {
    assert.ok(kickoff.content.includes(part), 'saved instructions retain the exact current arrival references')
  }
  assert.deepEqual(kickoff.basisScopes.map((scope) => scope.scopeId), [fixture.owner.id])
  const failed = await fixture.prisma.agentTriggerDelivery.create({ data: {
    triggerId: own.trigger.id, source: job.source, status: 'failed', retryCount: 1,
    dedupeKey: 'private-arrival-retry', nextRetryAt: new Date(),
    payload: { eventType: job.eventType, ...job.payload } as Prisma.InputJsonValue,
  } })
  await fixture.prisma.mailboxConnection.update({ where: { id: mailbox.id }, data: {
    ownershipRevision: { increment: 2 },
  } })
  await dispatchEventTriggers(fixture.prisma, { ...job, dedupeKey: 'returned-private-mailbox-owner' })
  assert.equal(await fixture.prisma.agentTriggerDelivery.count({ where: {
    triggerId: own.trigger.id, status: { not: 'failed' },
  } }), 1,
    'ownership moving away and back cannot revive an old queued arrival')
  await reattemptTriggerDelivery(fixture.prisma, {
    triggerId: own.trigger.id, type: 'event', source: job.source, payload: failed.payload,
    dedupeKey: failed.dedupeKey!, reuseDeliveryId: failed.id, retryCount: failed.retryCount,
  })
  const stopped = await fixture.prisma.agentTriggerDelivery.findUniqueOrThrow({ where: { id: failed.id } })
  assert.equal(stopped.nextRetryAt, null, 'a stale arrival retry settles instead of renewing forever')
  assert.equal(stopped.retryCount, 2)
  assert.equal(stopped.status, 'failed', 'retain the failed occurrence as evidence')
  await fixture.prisma.mailboxConnection.update({ where: { id: mailbox.id }, data: { status: 'disabled' } })
  await dispatchEventTriggers(fixture.prisma, { ...job, dedupeKey: 'disabled-private-mailbox' })
  assert.equal(await fixture.prisma.agentTriggerDelivery.count({ where: { triggerId: own.trigger.id } }), 2)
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
  await fixture.prisma.agentTrigger.update({ where: { id: own.trigger.id }, data: {
    config: { ...own.config, prompt: 'Notify me of this Gmail arrival.' },
  } })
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
  assert.ok(message.content.includes('Notify me of this Gmail arrival.'))
  for (const part of [`"connectionId":"${fixture.connection.id}"`, '"messageId":"new"', '"threadId":"thread-new"']) {
    assert.ok(message.content.includes(part), 'saved instructions preserve exact Gmail message references')
  }
  assert.ok(!message.content.includes('Printer question'), 'subject stays at the provider')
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


runDatabaseTest('arrival enqueue failure rolls back receipt and cursor; realtime failure cannot lose the wake', async (t) => {
  const fixture = await seed(t)
  fixture.setEvents([fixture.mail('retry-arrival', 'Receive once')])
  const job = await fixture.prisma.commsSyncJob.create({ data: {
    connectionId: fixture.connection.id, phase: 'incremental', cursor: 'previous-checkpoint',
  } })
  const faulty = fixture.prisma.$extends({ query: { $executeRaw: ({ args, query }) => {
    if ('values' in args && Array.isArray(args.values) && args.values.includes('trigger.event.dispatch')) throw new Error('injected enqueue failure')
    return query(args)
  } } })
  await assert.rejects(executeCommsIncrementalSyncJob({ prisma: faulty as unknown as PrismaClient,
    encryptionSecret: SECRET }, { connectionId: fixture.connection.id }), /injected enqueue failure/)
  assert.equal(await fixture.prisma.commsEvent.count({ where: { connectionId: fixture.connection.id } }), 0)
  assert.equal((await fixture.prisma.commsSyncJob.findUniqueOrThrow({ where: { id: job.id } })).cursor,
    'previous-checkpoint')
  assert.deepEqual(await fixture.jobs(), [])
  await executeCommsIncrementalSyncJob({ prisma: fixture.prisma, encryptionSecret: SECRET,
    realtimeTransport: { publishWs: async () => { throw new Error('injected websocket failure') } } },
  { connectionId: fixture.connection.id })
  assert.equal((await fixture.jobs()).length, 1)
  assert.equal((await fixture.prisma.commsSyncJob.findUniqueOrThrow({ where: { id: job.id } })).status, 'completed')
  await fixture.incremental()
  assert.equal((await fixture.jobs()).length, 1, 'receipt replay cannot enqueue another wake')
})
