import assert from 'node:assert/strict'
import test from 'node:test'
import type { PrismaClient } from '@prisma/client'
import { normalizeGmailDeletion, normalizeGmailMessage } from '@nessie/comms-google'
import { normalizeMicrosoftMessage } from '@nessie/comms-microsoft'
import { TriggerEventDispatchJobPayloadSchema } from '@nessie/schemas'
import { dispatchEmailArrivals } from '../src/control/comms-arrival-triggers.js'
import { watchSendersMatchKeys } from '../src/control/arrival-watch-keys.js'
import { loadEmailArrivalOwner } from '../src/control/comms-arrival-access.js'
import { queueWorkflowTriggerRun } from '../src/control/workflow-trigger-run.js'
import { mailArrivalRoutingAllowsTrigger } from '../src/control/mail-automation-routing.js'
import { mailArrivalReceipt } from '../src/control/comms-mail-receipt.js'

const connection = {
  id: '11111111-1111-4111-8111-111111111111',
  organizationId: '22222222-2222-4222-8222-222222222222',
  ownerUserId: '33333333-3333-4333-8333-333333333333',
  provider: 'google',
  externalUserId: 'owner@example.test',
  teamId: 'd81f20db-90db-477b-96bb-f11d757d49cb',
  mailAutomationSettings: { version: 1, teams: { 'd81f20db-90db-477b-96bb-f11d757d49cb': {
    defaultAction: 'ca961019-27ad-4ef3-9cb9-0b6838a8a881', folderActions: {}, routingTriggerIds: {},
  } } },
}

const gmail = (id: string, from = 'Customer Name <customer@example.test>') => normalizeGmailMessage(
  connection.externalUserId,
  {
    id,
    threadId: 'thread-1',
    internalDate: '1780000000000',
    payload: {
      mimeType: 'text/plain',
      headers: [{ name: 'From', value: from }, { name: 'Subject', value: 'Printer question' }],
      body: { data: Buffer.from('Private customer message').toString('base64url') },
    },
  },
)

const queueRecorder = () => {
  const payloads: unknown[] = []
  const prisma = {
    $executeRaw: async (query: { values: unknown[] }) => {
      const encoded = query.values.find((value) =>
        typeof value === 'string' && value.startsWith('{'))
      assert.equal(typeof encoded, 'string')
      payloads.push(JSON.parse(encoded as string))
      return 1
    },
  } as unknown as PrismaClient
  return { prisma, payloads }
}

const keyRing = () => ({ activeVersion: 'test', keys: { test: 'arrival-watch-test-root-material' } })

test('real Gmail arrivals enqueue only structural owner-attributed references without sender or content', async () => {
  const { prisma, payloads } = queueRecorder()
  const event = gmail('message-1')
  const beforeArrival = Date.now()
  assert.equal(await dispatchEmailArrivals(prisma, connection, [event], keyRing), 1)
  const afterArrival = Date.now()
  const job = TriggerEventDispatchJobPayloadSchema.parse(payloads[0])
  assert.equal(job.eventType, 'comms.email.received')
  assert.equal(job.actorContext.actor.actorId, connection.ownerUserId)
  assert.equal(typeof job.payload.observedAt, 'string')
  const observedAt = new Date(job.payload.observedAt as string).getTime()
  assert.ok(observedAt >= beforeArrival && observedAt <= afterArrival, 'the receiver stamps current arrival time')
  assert.equal(typeof job.payload.senderAddressKey, 'string')
  assert.equal(typeof job.payload.senderDomainKey, 'string')
  assert.deepEqual(job.payload, {
    connectionId: connection.id, provider: 'google', threadId: 'thread-1', messageId: event.messageId,
    receivedAt: event.occurredAt, hasAttachments: false, folderIds: [],
    automationExcluded: false, excludedFolderIds: [],
    observedAt: job.payload.observedAt,
    senderAddressKey: job.payload.senderAddressKey, senderDomainKey: job.payload.senderDomainKey,
  })
  // Arrival watches recognise the sender by keyed digest without the address being stored.
  assert.equal(watchSendersMatchKeys(['Customer@Example.test'], job.payload, keyRing), true)
  assert.equal(watchSendersMatchKeys(['@example.test'], job.payload, keyRing), true)
  assert.equal(watchSendersMatchKeys(['someone@example.test', '@elsewhere.test'], job.payload, keyRing), false)
  const otherRing = () => ({ activeVersion: 'other', keys: { other: 'a-different-deployment-root' } })
  assert.equal(watchSendersMatchKeys(['customer@example.test'], job.payload, otherRing), false,
    'a digest is only recognisable with the deployment key that made it')
  for (const content of ['Customer Name', 'customer@example.test', 'Printer question', 'Private customer message']) {
    assert.equal(JSON.stringify(job).includes(content), false, 'durable jobs contain no sender or message content')
  }
  assert.equal(job.dedupeKey, `email-arrival:${connection.id}:${event.canonicalMessageId}`)
})

test('repeated Graph arrivals preserve the provider folder and use one delivery dedupe key', async () => {
  const { prisma, payloads } = queueRecorder()
  const inboxId = 'AAMkOpaqueInbox='
  const microsoft = { ...connection, provider: 'microsoft' }
  const normalized = normalizeMicrosoftMessage('graph-tenant', { id: 'graph-message', conversationId: 'graph-thread',
    parentFolderId: inboxId, receivedDateTime: '2026-10-13T07:00:00Z' })
  const event = { ...normalized, mailFolderIds: [inboxId] }
  await dispatchEmailArrivals(prisma, microsoft, [event], keyRing)
  await dispatchEmailArrivals(prisma, microsoft, [event], keyRing)
  const jobs = payloads.map(payload => TriggerEventDispatchJobPayloadSchema.parse(payload))
  assert.equal(jobs.length, 2)
  assert.deepEqual(jobs.map(job => job.payload.folderIds), [[inboxId], [inboxId]])
  assert.deepEqual(new Set(jobs.map(job => job.dedupeKey)),
    new Set([`email-arrival:${connection.id}:${event.canonicalMessageId}`]))
})

test('native mail receipts retain replay identifiers and exclude all sender, subject and body data', () => {
  const event = { ...gmail('message-1'), contentHtml: '<p>Private customer HTML</p>',
    attachments: [{ name: 'Private customer attachment.pdf', mimeType: 'application/pdf' }] }
  assert.equal(event.senderDisplayName, 'Customer Name')
  assert.equal(event.senderEmail, 'customer@example.test')
  assert.equal(event.subject, 'Printer question')
  assert.equal(event.contentText, 'Private customer message')
  const receipt = mailArrivalReceipt(event)
  assert.deepEqual(receipt, {
    canonicalMessageId: event.canonicalMessageId, version: event.version, isDeleted: event.isDeleted,
    provider: event.provider, externalTenantId: event.externalTenantId, conversationId: event.conversationId,
    messageId: event.messageId, threadId: event.threadId, eventType: event.eventType,
    occurredAt: event.occurredAt, visibility: event.visibility,
    participants: [], attachments: [], mentions: [], reactions: [],
  })
  for (const key of ['senderExternalId', 'senderDisplayName', 'senderEmail', 'subject', 'contentText', 'contentHtml']) {
    assert.equal(key in receipt, false)
  }
})

test('edits, tombstones, own sends and another provider are not mail arrivals', async () => {
  const { prisma, payloads } = queueRecorder()
  const event = gmail('message-1')
  const deletion = normalizeGmailDeletion(connection.externalUserId,
    { threadId: 'thread-1', messageId: 'deleted' }, event.occurredAt)
  const events = [
    deletion,
    { ...event, eventType: 'message.updated' },
    gmail('sent', 'OWNER@example.test'),
    { ...event, provider: 'slack' as const },
  ]
  assert.equal(await dispatchEmailArrivals(prisma, connection, events, keyRing), 0)
  assert.equal(await dispatchEmailArrivals(prisma, { ...connection, provider: 'slack' }, [event], keyRing), 0)
  assert.deepEqual(payloads, [])
})

test('Gmail Spam and Trash placement excludes automation without changing explicit normalization or reads', async () => {
  const { prisma, payloads } = queueRecorder()
  for (const label of ['SPAM', 'TRASH']) {
    const event = normalizeGmailMessage(connection.externalUserId, { id: label, threadId: 'thread-1',
      labelIds: [label], payload: { headers: [{ name: 'Subject', value: 'User may inspect this mail' }] } })
    assert.equal(event.subject, 'User may inspect this mail')
    assert.equal(event.automationExcluded, true)
    assert.equal(await dispatchEmailArrivals(prisma, connection, [event], keyRing), 0)
  }
  assert.equal(await dispatchEmailArrivals(prisma, connection, [gmail('genuine')], keyRing), 1)
  assert.equal(payloads.length, 1)
})

test('every new arrival in a bounded provider page is dispatched', async () => {
  const { prisma, payloads } = queueRecorder()
  const events = Array.from({ length: 40 }, (_, index) => gmail(`message-${index}`))
  assert.equal(await dispatchEmailArrivals(prisma, connection, events, keyRing), 40)
  assert.equal(payloads.length, 40)
})

test('malformed personal-mail event ids are rejected before a database query', async () => {
  const forbiddenDatabase = new Proxy({}, { get: () => { throw new Error('Unexpected database query') } })
  for (const connectionId of [undefined, '', 'not-an-id', 42]) {
    assert.equal(await loadEmailArrivalOwner(forbiddenDatabase as PrismaClient, {
      connectionId, organizationId: connection.organizationId, ownerUserId: connection.ownerUserId,
    }), null)
  }
})

test('a workflow delivery retry cannot bypass the personal-mail boundary', async () => {
  const forbiddenDatabase = new Proxy({}, { get: () => { throw new Error('Unexpected database write') } })
  await queueWorkflowTriggerRun(forbiddenDatabase as PrismaClient, {
    payload: { eventType: 'comms.email.received', connectionId: connection.id },
    source: 'comms.sync',
    trigger: {
      launchRevision: '00000000000000000000',
      id: '44444444-4444-4444-8444-444444444444',
      type: 'event',
      workflowInstallation: {
        active: true,
        status: 'active',
        id: '55555555-5555-4555-8555-555555555555',
        organizationId: connection.organizationId,
        channelId: null,
        projectId: null,
        teamId: null,
      },
    },
  })
})

test('native intake cannot use an Inbox route to bypass an unset Spam action', async () => {
  const { prisma, payloads } = queueRecorder()
  const team = 'd81f20db-90db-477b-96bb-f11d757d49cb'
  const agent = 'ca961019-27ad-4ef3-9cb9-0b6838a8a881'
  const event = normalizeGmailMessage(connection.externalUserId,
    { id: 'spam-inbox', threadId: 'thread-1', labelIds: ['INBOX', 'SPAM'] })
  const policy = (folderActions: Record<string, string>, defaultAction = agent) => ({
    ...connection, teamId: team,
    mailAutomationSettings: { version: 1, teams: { [team]: { defaultAction, folderActions, routingTriggerIds: {} } } },
  })
  assert.equal(await dispatchEmailArrivals(prisma, policy({ INBOX: agent }), [event], keyRing), 0)
  assert.equal(await dispatchEmailArrivals(prisma, policy({ SPAM: 'inherit' }, 'inherit'), [event], keyRing), 0)
  assert.equal(await dispatchEmailArrivals(prisma, policy({ SPAM: 'inherit' }), [event], keyRing), 1)
  assert.deepEqual(TriggerEventDispatchJobPayloadSchema.parse(payloads[0]).payload.excludedFolderIds, ['SPAM'])
})


test('native mail routes never admit workflow-only triggers with no agent', () => {
  const agentId = '8c5dab69-f6fa-4ac2-85c6-4bc1d73d603e'
  const id = 'd9208435-f53a-49a1-93ce-fe0a5720aebf'
  for (const config of [{ events: ['comms.email.received'] }, { mailboxRouting: {} }]) {
    for (const route of [{ action: 'inherit' }, { action: 'none' }, { action: agentId, triggerId: id }]) {
      assert.equal(mailArrivalRoutingAllowsTrigger(route, { id, agentId: null, config }), false)
    }
  }
  assert.equal(mailArrivalRoutingAllowsTrigger({ action: 'inherit' }, { id, agentId, config: {} }), false)
  assert.equal(mailArrivalRoutingAllowsTrigger({ action: agentId, triggerId: id },
    { id, agentId, config: { mailboxRouting: {} } }), true)
})


test('Sent arrivals default to no action while an explicit Sent workflow may wake', async () => {
  const { prisma, payloads } = queueRecorder()
  const event = normalizeGmailMessage(connection.externalUserId, { id: 'sent-1', threadId: 'thread-1', labelIds: ['SENT'] })
  assert.equal(await dispatchEmailArrivals(prisma, connection, [event], keyRing), 0)
  const agent = connection.mailAutomationSettings.teams[connection.teamId]!.defaultAction
  const selected = { ...connection, mailAutomationSettings: { version: 1, teams: { [connection.teamId]: {
    defaultAction: agent, folderActions: { SENT: agent }, routingTriggerIds: {},
  } } } }
  assert.equal(await dispatchEmailArrivals(prisma, selected, [event], keyRing), 1)
  assert.deepEqual(TriggerEventDispatchJobPayloadSchema.parse(payloads[0]).payload.excludedFolderIds, ['SENT'])
})


test('saved exact-account PA notification triggers remain independent of the generic reader default', () => {
  const accountId = connection.id
  const agentId = '8c5dab69-f6fa-4ac2-85c6-4bc1d73d603e'
  const id = 'd9208435-f53a-49a1-93ce-fe0a5720aebf'
  const config = { events: ['comms.email.received'], filter: { connectionId: accountId } }
  const route = { action: 'none', ownerWatchers: { accountId, agentIds: [agentId],
    payload: { connectionId: accountId } } }
  assert.equal(mailArrivalRoutingAllowsTrigger(route, { id, agentId, config }), true)
  assert.equal(mailArrivalRoutingAllowsTrigger({ ...route, action: agentId, triggerId: id },
    { id, agentId, config }), false, 'a selected dedicated reader excludes the standalone notification wake')
  assert.equal(mailArrivalRoutingAllowsTrigger({ ...route, action: id, recipients: { [id]: id } },
    { id, agentId, config }), true, 'a different reader leaves the standalone notification eligible')
  assert.equal(mailArrivalRoutingAllowsTrigger(route,
    { id, agentId, config: { events: config.events } }), false)
  assert.equal(mailArrivalRoutingAllowsTrigger(route,
    { id, agentId, config: { ...config, mailboxRouting: {} } }), false)
  assert.equal(mailArrivalRoutingAllowsTrigger(route, { id, agentId: id, config }), false)
  assert.equal(mailArrivalRoutingAllowsTrigger(route, { id, agentId, config: {
    ...config, filter: { connectionId: accountId, folder: 'other' } } }), false)
})


test('an exact sender watch remains eligible alongside a selected reader with live account access', () => {
  const accountId = connection.id
  const agentId = '8c5dab69-f6fa-4ac2-85c6-4bc1d73d603e'
  const id = 'd9208435-f53a-49a1-93ce-fe0a5720aebf'
  const config = { emailSource: { version: 1, account: { kind: 'provider', id: accountId },
    senderAccount: { kind: 'provider', id: agentId } } }
  const route = { action: agentId, recipients: { [agentId]: id },
    ownerWatchers: { accountId, agentIds: [agentId], payload: { connectionId: accountId } } }
  assert.equal(mailArrivalRoutingAllowsTrigger(route, { id, agentId, config }), true)
  assert.equal(mailArrivalRoutingAllowsTrigger({ ...route, ownerWatchers: undefined }, { id, agentId, config }), false)
})
