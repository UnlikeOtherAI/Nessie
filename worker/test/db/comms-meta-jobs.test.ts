import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import test from 'node:test'

import { MetaGraphError } from '@nessie/comms-meta'
import { createFileService, getStorage } from '@nessie/runtime'

import { importCommsMetaHistoryJob } from '../../src/control/comms-meta-history.js'
import { sweepCommsMetaConnections, verifyCommsMetaConnection } from '../../src/control/comms-meta-verify.js'
import { processCommsMetaWebhookJob } from '../../src/control/comms-meta-webhook.js'
import {
  fakeWorkerMetaClient,
  graphId,
  META_WORKER_ENCRYPTION,
  withWorkerMetaChannel,
  type WorkerMetaFixture,
} from './comms-meta-fixture.js'

const databaseTest = process.env.DATABASE_URL ? test : test.skip

const delivery = (accountId: string, customerId: string, text: string) => JSON.stringify({
  object: 'page',
  entry: [{ id: accountId, time: Date.now(), messaging: [{
    sender: { id: customerId }, recipient: { id: accountId }, timestamp: Date.now(),
    message: { mid: `m_${randomUUID()}`, text },
  }] }],
})

const storageDir = mkdtemp(join(tmpdir(), 'comms-meta-jobs-'))
test.after(async () => { await rm(await storageDir, { recursive: true, force: true }) })

const jobDeps = async (fixture: WorkerMetaFixture, client: ReturnType<typeof fakeWorkerMetaClient>['client'] | null) => ({
  prisma: fixture.prisma, encryptionKeyRing: META_WORKER_ENCRYPTION, client,
  realtimeTransport: { publishWs: async () => undefined },
  fileService: createFileService({
    prisma: fixture.prisma,
    storage: getStorage({ provider: 'filesystem', localPath: await storageDir }),
    maxUploadBytes: 4 * 1024 * 1024,
  }),
})

// A real 8×8 JPEG, so the FileService strips and thumbnails it as it would a customer's photo.
const JPEG = Buffer.from('/9j/2wBDAAYEBQYFBAYGBQYHBwYIChAKCgkJChQODwwQFxQYGBcUFhYaHSUfGhsjHBYWICwgIyYnKSopGR8tMC0o'
  + 'MCUoKSj/2wBDAQcHBwoIChMKChMoGhYaKCgoKCgoKCgoKCgoKCgoKCgoKCgoKCgoKCgoKCgoKCgoKCgoKCgoKCgoKCgoKCgoKCj/wAARCAAI'
  + 'AAgDASIAAhEBAxEB/8QAFQABAQAAAAAAAAAAAAAAAAAAAAX/xAAUEAEAAAAAAAAAAAAAAAAAAAAA/8QAFQEBAQAAAAAAAAAAAAAAAAAABQf/'
  + 'xAAUEQEAAAAAAAAAAAAAAAAAAAAA/9oADAMBAAIRAxEAPwC6AVSp/9k=', 'base64')

databaseTest('the webhook job stores a message for a connected Page and drops one nobody connected', async () => {
  await withWorkerMetaChannel(async (fixture) => {
    const customerId = graphId()
    const meta = fakeWorkerMetaClient({ customerProfile: async () => ({ displayName: 'Jana Nováková', pictureUrl: null }) })
    await processCommsMetaWebhookJob(await jobDeps(fixture, meta.client), {
      rawBody: delivery(fixture.pageId, customerId, 'Dobrý den, máte otevřeno i v neděli? 🙏'),
      receivedAt: new Date().toISOString(),
    })
    const stream = await fixture.prisma.commsStream.findUniqueOrThrow({
      where: { endpointId_externalStreamId: { endpointId: fixture.facebookEndpointId, externalStreamId: customerId } },
      include: { messages: true, conversations: { include: { conversation: true } } },
    })
    assert.equal(stream.messages.length, 1)
    assert.equal(stream.customerDisplayName, 'Jana Nováková')
    assert.equal(stream.conversations[0]!.conversation.state, 'needs_reply')
    assert.deepEqual(meta.callsTo('customerProfile').map((call) => call.input), [{
      provider: 'facebook', customerId, pageToken: fixture.pageToken,
    }])

    const stranger = graphId()
    await processCommsMetaWebhookJob(await jobDeps(fixture, meta.client), {
      rawBody: delivery(graphId(), stranger, 'hello?'), receivedAt: new Date().toISOString(),
    })
    await processCommsMetaWebhookJob(await jobDeps(fixture, meta.client), {
      rawBody: '{"object":"page","entry":[', receivedAt: new Date().toISOString(),
    })
    assert.equal(await fixture.prisma.commsStream.count({ where: { externalStreamId: stranger } }), 0)
  })
})

databaseTest('a receipt-only delivery marks the replies it covers; one beside a message lands after it', async () => {
  await withWorkerMetaChannel(async (fixture) => {
    const customerId = graphId()
    const meta = fakeWorkerMetaClient()
    await processCommsMetaWebhookJob(await jobDeps(fixture, meta.client), {
      rawBody: delivery(fixture.pageId, customerId, 'Hola! cuanto tarda el envio a Valencia?'),
      receivedAt: new Date().toISOString(),
    })
    const stream = await fixture.prisma.commsStream.findUniqueOrThrow({
      where: { endpointId_externalStreamId: { endpointId: fixture.facebookEndpointId, externalStreamId: customerId } },
      include: { conversations: true },
    })
    const sentAt = Date.now() - 30_000
    const reply = await fixture.prisma.commsMessage.create({ data: {
      conversationId: stream.conversations[0]!.conversationId, streamId: stream.id, kind: 'outbound',
      body: 'Dos o tres días laborables.', occurredAt: new Date(sentAt), deliveryState: 'sent',
      providerMessageId: `m_${randomUUID()}`, clientRequestId: randomUUID(),
    } })
    const receipts = (...messaging: unknown[]) => JSON.stringify({
      object: 'page', entry: [{ id: fixture.pageId, time: Date.now(), messaging }],
    })
    const fromCustomer = (fields: Record<string, unknown>) => ({
      sender: { id: customerId }, recipient: { id: fixture.pageId }, timestamp: sentAt + 5_000, ...fields,
    })
    await processCommsMetaWebhookJob(await jobDeps(fixture, meta.client), {
      rawBody: receipts(fromCustomer({ delivery: { mids: [reply.providerMessageId], watermark: sentAt } })),
      receivedAt: new Date().toISOString(),
    })
    const delivered = await fixture.prisma.commsMessage.findUniqueOrThrow({ where: { id: reply.id } })
    assert.deepEqual([delivered.deliveredAt, delivered.readAt], [new Date(sentAt + 5_000), null])
    await processCommsMetaWebhookJob(await jobDeps(fixture, meta.client), {
      rawBody: receipts(
        fromCustomer({ read: { watermark: sentAt + 1_000 } }),
        fromCustomer({ message: { mid: `m_${randomUUID()}`, text: 'vale gracias!!' } }),
      ),
      receivedAt: new Date().toISOString(),
    })
    const read = await fixture.prisma.commsMessage.findUniqueOrThrow({ where: { id: reply.id } })
    assert.deepEqual([read.deliveredAt, read.readAt], [new Date(sentAt + 5_000), new Date(sentAt + 5_000)])
    assert.equal(await fixture.prisma.commsMessage.count({ where: { streamId: stream.id, kind: 'inbound' } }), 2)
  })
})

databaseTest('the webhook job stores the customer’s picture after their message, and a broken one leaves none', async () => {
  await withWorkerMetaChannel(async (fixture) => {
    const pictureUrl = 'https://scontent.xx.fbcdn.net/v/profile.jpg?oh=signed'
    const pictured = graphId()
    const broken = graphId()
    let fetched = 0
    const meta = fakeWorkerMetaClient({
      customerProfile: async () => ({ displayName: 'Lucía Fernández', pictureUrl }),
      customerPicture: async () => {
        fetched += 1
        return fetched === 1 ? { bytes: JPEG, mime: 'image/jpeg' } : null
      },
    })
    for (const customerId of [pictured, broken]) {
      await processCommsMetaWebhookJob(await jobDeps(fixture, meta.client), {
        rawBody: delivery(fixture.pageId, customerId, 'hola!! tienen talla M?'), receivedAt: new Date().toISOString(),
      })
    }
    assert.deepEqual(meta.callsTo('customerPicture').map((call) => call.input), [{ url: pictureUrl }, { url: pictureUrl }])
    const streamOf = (customerId: string) => fixture.prisma.commsStream.findUniqueOrThrow({
      where: { endpointId_externalStreamId: { endpointId: fixture.facebookEndpointId, externalStreamId: customerId } },
      include: { customerPicture: true, messages: true },
    })
    const stored = await streamOf(pictured)
    assert.equal(stored.customerPicture?.mime, 'image/jpeg')
    assert.equal(stored.customerPicture?.organizationId, fixture.organizationId)
    assert.ok(stored.customerPictureCheckedAt)
    const missing = await streamOf(broken)
    assert.equal(missing.customerPictureAttachmentId, null)
    assert.equal(missing.customerPictureCheckedAt, null, 'the next lookup, a day later, tries again')
    assert.equal(missing.messages.length, 1)
  })
})

databaseTest('a refused profile lookup still stores the message and claims reconnecting once', async () => {
  await withWorkerMetaChannel(async (fixture) => {
    const meta = fakeWorkerMetaClient({
      customerProfile: async () => { throw new MetaGraphError({ code: 'NEEDS_REAUTHORIZATION', httpStatus: 401 }) },
    })
    const customerId = graphId()
    await processCommsMetaWebhookJob(await jobDeps(fixture, meta.client), {
      rawBody: delivery(fixture.pageId, customerId, 'r u guys open tmrw'), receivedAt: new Date().toISOString(),
    })
    assert.equal(await fixture.prisma.commsMessage.count({
      where: { stream: { endpointId: fixture.facebookEndpointId, externalStreamId: customerId } },
    }), 1)
    const endpoint = await fixture.prisma.commsEndpoint.findUniqueOrThrow({ where: { id: fixture.facebookEndpointId } })
    assert.deepEqual([endpoint.syncHealthCode, endpoint.healthRevision], ['provider_needs_reauthorization', 1])
    const connection = await fixture.prisma.commsMetaPageConnection.findUniqueOrThrow({
      where: { id: fixture.connectionId },
    })
    assert.equal(connection.status, 'needs_reauthorization')
  })
})

databaseTest('the history job imports only messages older than the channel and leaves it healthy', async () => {
  await withWorkerMetaChannel(async (fixture) => {
    const customerId = graphId()
    const before = new Date(fixture.endpointCreatedAt.getTime() - 60_000).toISOString()
    const after = new Date(fixture.endpointCreatedAt.getTime() + 60_000).toISOString()
    const message = (kind: 'message' | 'echo', text: string, occurredAt: string) => ({
      provider: 'instagram' as const, accountId: fixture.instagramAccountId, customerId, kind,
      messageId: `m_${randomUUID()}`, text, attachments: [], occurredAt, metadata: null,
    })
    const meta = fakeWorkerMetaClient({
      listConversations: async () => [{
        customerId,
        customerName: 'Giulia Rossi',
        messages: [
          message('message', 'Ciao! Avete la tazza rossa? ☕', before),
          message('echo', 'Sì, certo!', before),
          message('message', 'perfetto, grazie mille', after),
        ],
      }],
    })
    await importCommsMetaHistoryJob(await jobDeps(fixture, meta.client), { endpointId: fixture.instagramEndpointId })
    assert.deepEqual(meta.callsTo('listConversations').map((call) => call.input), [{
      provider: 'instagram', pageId: fixture.pageId, pageToken: fixture.pageToken,
      conversations: 20, messagesEach: 20,
    }])
    const stream = await fixture.prisma.commsStream.findUniqueOrThrow({
      where: { endpointId_externalStreamId: { endpointId: fixture.instagramEndpointId, externalStreamId: customerId } },
      include: { messages: true, conversations: { include: { conversation: true } } },
    })
    assert.equal(stream.messages.length, 2, 'the webhook owns everything after the channel was made')
    assert.ok(stream.messages.every((row) => row.importedAt !== null))
    assert.equal(stream.customerDisplayName, 'Giulia Rossi')
    assert.equal(stream.conversations[0]!.conversation.state, 'resolved')
    const endpoint = await fixture.prisma.commsEndpoint.findUniqueOrThrow({
      where: { id: fixture.instagramEndpointId },
    })
    assert.equal(endpoint.syncHealthCode, 'healthy')
    assert.deepEqual([endpoint.syncClaimId, endpoint.syncLeaseUntil], [null, null], 'the lease is released')
    assert.ok(endpoint.lastSyncedAt && endpoint.historyCompleteAt)
  })
})

databaseTest('the history job leaves a channel whose lease another import holds alone', async () => {
  await withWorkerMetaChannel(async (fixture) => {
    const holder = randomUUID()
    await fixture.prisma.commsEndpoint.update({
      where: { id: fixture.facebookEndpointId },
      data: { syncClaimId: holder, syncLeaseUntil: new Date(Date.now() + 60_000) },
    })
    const meta = fakeWorkerMetaClient()
    await importCommsMetaHistoryJob(await jobDeps(fixture, meta.client), { endpointId: fixture.facebookEndpointId })
    assert.equal(meta.calls.length, 0)
    const endpoint = await fixture.prisma.commsEndpoint.findUniqueOrThrow({ where: { id: fixture.facebookEndpointId } })
    assert.equal(endpoint.syncClaimId, holder)
  })
})

databaseTest('the verify job subscribes a Page again once and claims reconnecting on a refusal', async () => {
  await withWorkerMetaChannel(async (fixture) => {
    const unsubscribed = fakeWorkerMetaClient({
      verifyPage: async () => ({ name: 'Harbour Books & Café', subscribed: false }),
    })
    await verifyCommsMetaConnection(await jobDeps(fixture, unsubscribed.client), { connectionId: fixture.connectionId })
    assert.equal(unsubscribed.callsTo('subscribePage').length, 1)
    const verified = await fixture.prisma.commsMetaPageConnection.findUniqueOrThrow({
      where: { id: fixture.connectionId },
    })
    assert.equal(verified.pageName, 'Harbour Books & Café')
    assert.ok(verified.lastVerifiedAt)

    const refused = fakeWorkerMetaClient({
      verifyPage: async () => { throw new MetaGraphError({ code: 'NEEDS_REAUTHORIZATION', graphCode: 190 }) },
    })
    await verifyCommsMetaConnection(await jobDeps(fixture, refused.client), { connectionId: fixture.connectionId })
    const endpoints = await fixture.prisma.commsEndpoint.findMany({
      where: { metaPageConnectionId: fixture.connectionId }, orderBy: { provider: 'asc' },
    })
    assert.deepEqual(endpoints.map((row) => [row.syncHealthCode, row.healthRevision]), [
      ['provider_needs_reauthorization', 1], ['provider_needs_reauthorization', 1],
    ])
    assert.equal(await fixture.prisma.queueJob.count({
      where: { idempotencyKey: { in: endpoints.map((row) => `clients-attention:endpoint:${row.id}:1`) } },
    }), 2, 'one alert per channel, once')
    await verifyCommsMetaConnection(await jobDeps(fixture, refused.client), { connectionId: fixture.connectionId })
    assert.equal(refused.callsTo('verifyPage').length, 1, 'a refused connection is not asked again')
  })
})

databaseTest('the verify sweep queues each active connection once per bucket', async () => {
  await withWorkerMetaChannel(async (fixture) => {
    const bucket = Math.floor(Date.now() / 900_000) + 1_000_000
    const key = `comms-meta-verify:${fixture.connectionId}:${bucket}`
    try {
      await sweepCommsMetaConnections(fixture.prisma, bucket)
      await sweepCommsMetaConnections(fixture.prisma, bucket)
      assert.equal(await fixture.prisma.queueJob.count({ where: { idempotencyKey: key } }), 1)
    } finally {
      await fixture.prisma.queueJob.deleteMany({ where: { idempotencyKey: { startsWith: 'comms-meta-verify:' , endsWith: `:${bucket}` } } })
    }
  })
})

databaseTest('every Clients Meta job does nothing when Meta is not configured', async () => {
  await withWorkerMetaChannel(async (fixture) => {
    const customerId = graphId()
    await processCommsMetaWebhookJob(await jobDeps(fixture, null), {
      rawBody: delivery(fixture.pageId, customerId, 'hallo'), receivedAt: new Date().toISOString(),
    })
    await importCommsMetaHistoryJob(await jobDeps(fixture, null), { endpointId: fixture.facebookEndpointId })
    await verifyCommsMetaConnection(await jobDeps(fixture, null), { connectionId: fixture.connectionId })
    assert.equal(await fixture.prisma.commsStream.count({ where: { externalStreamId: customerId } }), 0)
    const endpoint = await fixture.prisma.commsEndpoint.findUniqueOrThrow({ where: { id: fixture.facebookEndpointId } })
    assert.equal(endpoint.syncHealthCode, 'catching_up')
  })
})
