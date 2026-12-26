import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import test from 'node:test'
import { commsEndpointAudienceWhere } from '@nessie/runtime'
import { getGoogleCapability } from '@nessie/schemas/google-capabilities'

import { commsConversationWhere, type CommsConversationScope } from '../src/comms-conversation-query.js'
import { syncPrivateOutboxEndpointReplies } from '../src/comms-private-outbox-sync.js'
import { GmailReadUnavailable } from '../src/connected-mail-core.js'
import { usePrivateOutboxSender } from '../src/outbox/private-email-senders.js'
import { outboxFixture } from './outbox-fixture.js'

test('syncPrivateOutboxEndpointReplies imports customer replies on tracked Outbox threads without touching unrelated personal mail', async (t) => {
  const f = await outboxFixture(t)
  const { prisma } = f
  const organizationId = f.organization.id
  const teamId = f.team.id
  const ownerId = f.reviewer.id
  const ownerEmail = 'robin.volf@kilomayo.com'

  const gmail = await prisma.commsConnection.create({
    data: {
      organizationId,
      teamId,
      ownerUserId: ownerId,
      provider: 'google',
      providerAccountId: randomUUID(),
      externalTenantId: 'google',
      externalUserId: ownerEmail,
      grantedScopes: [
        ...getGoogleCapability('gmail.send').scopes,
        ...getGoogleCapability('gmail.read').scopes,
      ],
      authorizationRevision: 1,
      status: 'active',
    },
  })

  const sendersScope = {
    organizationId,
    teamId,
    userId: ownerId,
    privateSenders: { kind: 'owner' as const },
  }
  const { privateOutboxEmailSenders } = await import('../src/outbox/private-email-senders.js')
  const sender = (await privateOutboxEmailSenders(prisma, sendersScope)).find((s) => s.accountId === gmail.id)!
  assert.ok(sender)

  const privEndpoint = await prisma.$transaction((tx) => usePrivateOutboxSender(tx, sendersScope, sender.id))
  const sentAt = new Date('2026-12-08T12:00:00.000Z')
  const outboundKey = randomUUID()
  const conversation = await prisma.commsConversation.create({
    data: {
      organizationId,
      topic: 'Bar pri partii deskovky',
      state: 'waiting_on_customer',
      awaitingFirstReply: true,
      assignedUserId: ownerId,
      latestMessageAt: sentAt,
    },
  })
  const stream = await prisma.commsStream.create({
    data: {
      endpointId: privEndpoint.id,
      externalStreamId: `outbound:${outboundKey}`,
      customerAddress: 'martin@spirit-bar.cz',
      conversations: { create: { conversationId: conversation.id } },
    },
  })
  await prisma.commsMessage.create({
    data: {
      conversationId: conversation.id,
      streamId: stream.id,
      clientRequestId: outboundKey,
      providerMessageId: 'gmail-msg-out-1',
      rfcMessageId: `${outboundKey}@kilomayo.com`,
      kind: 'outbound',
      deliveryState: 'sent',
      authorUserId: ownerId,
      body: 'Dobry den, v SPiRiTu...',
      occurredAt: sentAt,
    },
  })

  const scopeFor = async (actorUserId: string): Promise<CommsConversationScope> => ({
    organizationId,
    actorUserId,
    teamIds: [teamId],
    endpoints: await prisma.commsEndpoint.findMany({
      where: { organizationId, teamId, ...commsEndpointAudienceWhere(actorUserId) },
      select: { id: true, teamId: true },
    }),
  })
  const inInboxFor = async (actorUserId: string) => prisma.commsConversation.count({
    where: { AND: [commsConversationWhere(await scopeFor(actorUserId), {}), { id: conversation.id }] },
  })
  assert.equal(await inInboxFor(ownerId), 0, 'waiting outbound stays out of Inbox before reply')
  assert.equal(await inInboxFor(f.teammate.id), 0, 'waiting outbound stays out of Inbox for teammate too')

  let readUnrelated = false
  let reads = 0
  let version = '100'
  const syncDeps = {
    encryptionSecret: 'test-encryption-secret',
    gmailThreadLookup: async (
      _p: unknown, _a: unknown, _id: string, _deps: unknown, lookup: { providerMessageId: string | null },
    ) =>
      lookup.providerMessageId === 'gmail-msg-out-1' ? 'gmail-thread-spirit' : null,
    gmailInboxChanges: async () => [
      { id: 'unrelated-personal-thread', historyId: '481516' },
      { id: 'gmail-thread-spirit', historyId: version },
    ],
    readThread: async (_p: unknown, _a: unknown, q: { threadId: string }) => {
      reads += 1
      if (q.threadId === 'unrelated-personal-thread') {
        readUnrelated = true
        throw new Error('Privacy violation: unrelated personal mail must never be read')
      }
      return {
        id: 'gmail-thread-spirit',
        earlierMessagesMayExist: false,
        messages: [
          {
            id: 'gmail-msg-out-1',
            messageId: `${outboundKey}@kilomayo.com`,
            threadId: 'gmail-thread-spirit',
            from: ownerEmail,
            to: ['martin@spirit-bar.cz'],
            cc: [],
            subject: 'Bar pri partii deskovky',
            receivedAt: sentAt.toISOString(),
            arrivedAt: sentAt.toISOString(),
            body: 'Dobry den, v SPiRiTu...',
            bodyFormat: 'text' as const,
            blockedRemoteContent: false,
            providerSent: true,
            attachments: [],
            inReplyTo: null,
          },
          {
            id: 'gmail-msg-reply-1',
            messageId: 'reply-1@spirit-bar.cz',
            threadId: 'gmail-thread-spirit',
            from: 'Martin Jagr <martin@spirit-bar.cz>',
            to: [ownerEmail],
            cc: [],
            subject: 'Re: Bar pri partii deskovky',
            receivedAt: '2026-12-08T13:03:00.000Z',
            arrivedAt: '2026-12-08T13:03:00.000Z',
            body: 'Ne, diky, ani nevim co po me chcete.',
            bodyFormat: 'text' as const,
            blockedRemoteContent: false,
            providerSent: false,
            attachments: [],
            inReplyTo: `${outboundKey}@kilomayo.com`,
          },
        ],
      }
    },
  }

  const firstRun = await syncPrivateOutboxEndpointReplies(prisma, { endpointId: privEndpoint.id, organizationId }, syncDeps)
  assert.equal(readUnrelated, false)
  assert.equal(firstRun.importedThreads, 1)
  assert.equal(firstRun.importedMessages, 1)

  const upgradedStream = await prisma.commsStream.findUniqueOrThrow({ where: { id: stream.id } })
  assert.equal(upgradedStream.externalStreamId, 'gmail-thread-spirit')
  assert.ok(upgradedStream.identityId, 'customer identity created upon reply')

  assert.equal(await prisma.commsStream.count({ where: { endpointId: privEndpoint.id } }), 1,
    'never imports unrelated personal mail as new streams')
  const updatedConv = await prisma.commsConversation.findUniqueOrThrow({ where: { id: conversation.id } })
  assert.equal(updatedConv.awaitingFirstReply, false)
  assert.equal(updatedConv.state, 'needs_reply')
  assert.ok(updatedConv.oldestNeedsReplyAt)

  assert.equal(await inInboxFor(ownerId), 1, 'replied thread enters Clients Inbox for owner')
  assert.equal(await inInboxFor(f.teammate.id), 1, 'replied thread enters Clients Inbox for teammates')

  const secondRun = await syncPrivateOutboxEndpointReplies(prisma, { endpointId: privEndpoint.id, organizationId }, syncDeps)
  assert.equal(secondRun.importedMessages, 0, 'idempotent re-sync')
  assert.equal(reads, 1, 'no body read for a matching history id')
  const state = async () => (await prisma.commsEndpoint.findUniqueOrThrow({
    where: { id: privEndpoint.id },
  })).liveCursor
  const saved = await state()
  assert.ok(saved && saved.includes(stream.id))
  assert.ok(!saved.includes('unrelated-personal-thread') && !saved.includes('481516'))
  version = '101'
  await assert.rejects(syncPrivateOutboxEndpointReplies(prisma, { endpointId: privEndpoint.id, organizationId }, {
    ...syncDeps, readThread: async () => { throw new Error('interrupted') },
  }), /interrupted/)
  assert.equal(await state(), saved, 'a failed import must not acknowledge the new version')
  await syncPrivateOutboxEndpointReplies(prisma, { endpointId: privEndpoint.id, organizationId }, syncDeps)
  assert.equal(reads, 2)
  assert.notEqual(await state(), saved)

  const input = { endpointId: privEndpoint.id, organizationId }
  const status = () => prisma.commsEndpoint.findUniqueOrThrow({ where: { id: privEndpoint.id } })
  for (const n of [1, 2]) {
    const waiting = await prisma.commsConversation.create({ data: {
      organizationId, state: 'waiting_on_customer', awaitingFirstReply: true, assignedUserId: ownerId,
      topic: 'Waiting ' + n, latestMessageAt: sentAt,
    } })
    await prisma.commsStream.create({ data: {
      endpointId: privEndpoint.id, externalStreamId: 'waiting-' + n, customerAddress: 'test' + n + '@example.test',
      conversations: { create: { conversationId: waiting.id } },
    } })
  }
  version = '102'
  await prisma.commsEndpoint.update({ where: { id: privEndpoint.id }, data: { lastReconciledAt: null } })
  const before = await status()
  const requested: string[] = []
  const partial = await syncPrivateOutboxEndpointReplies(prisma, input, {
    ...syncDeps, readThread: async (p, a, q) => {
      requested.push(q.threadId)
      if (q.threadId !== 'gmail-thread-spirit') throw new GmailReadUnavailable(true)
      const result = await syncDeps.readThread(p, a, q)
      return { ...result, messages: [{ ...result.messages[1]!, id: 'gmail-r2', messageId: 'reply-2@example.test' }] }
    },
  })
  assert.equal(requested.length, 2, 'quota stops the pass without requesting the last waiting thread')
  assert.equal(partial.importedMessages, 1, 'the earlier successful reply was committed')
  const paused = await status()
  assert.equal(paused.syncHealthCode, 'temporarily_unavailable')
  assert.ok(paused.lastReconciledAt, 'the sweep waits for its normal interval')
  assert.deepEqual(paused.lastSyncedAt, before.lastSyncedAt)
  const resumed: string[] = []
  const retry = await syncPrivateOutboxEndpointReplies(prisma, input, {
    ...syncDeps, readThread: async (_p, _a, q) => {
      resumed.push(q.threadId)
      return { id: q.threadId, earlierMessagesMayExist: false, messages: [] }
    },
  })
  assert.equal(retry.importedMessages, 0)
  assert.equal(resumed.length, 2)
  assert.equal(resumed[1], requested[1], 'other waiting mail gets a turn before the failed row is retried')
  assert.deepEqual(resumed.sort(), ['waiting-1', 'waiting-2'], 'the successfully imported thread was not reopened')
  assert.equal((await status()).syncHealthCode, 'healthy')
  const prior = await state()
  await syncPrivateOutboxEndpointReplies(prisma, input, {
    ...syncDeps, gmailInboxChanges: async () => { throw new GmailReadUnavailable(true) },
    readThread: async () => assert.fail('the inbox index was unavailable'),
  })
  assert.equal(await state(), prior, 'an unavailable index does not discard known versions')

  version = '103'
  await assert.rejects(syncPrivateOutboxEndpointReplies(prisma, input, {
    ...syncDeps, readThread: async (p, a, q) => {
      await prisma.commsEndpoint.updateMany({ where: { id: privEndpoint.id }, data: { status: 'read_only' } })
      return syncDeps.readThread(p, a, q)
    },
  }), { code: 'NOT_FOUND' })
  assert.equal(await state(), prior, 'a revoked binding cannot advance the cursor')
})
