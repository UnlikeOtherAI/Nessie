import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import test from 'node:test'

import { MetaGraphError, type MetaProvider } from '@nessie/comms-meta'

import { importCommsMetaEvents } from '../src/comms-meta-intake.js'
import { CommsMetaReplyError, sendCommsMetaReply, type CommsMetaReplyInput } from '../src/comms-meta-reply.js'
import {
  fakeMetaClient,
  graphId,
  META_TEST_ENCRYPTION,
  metaEvent,
  withMetaChannel,
  type MetaChannelFixture,
} from './comms-meta-support.js'

/*
 * A person's files on a Facebook reply (docs/standards/clients-meta-channels.md
 * → "Files"): uploaded to the Page before dispatch, then the words and each
 * file sent as their own messages under the send key; a later part failing
 * after an earlier one went out is never sent again; Instagram refuses files.
 */

const databaseTest = process.env.DATABASE_URL ? test : test.skip

const openConversation = async (fixture: MetaChannelFixture, provider: MetaProvider = 'facebook') => {
  const endpointId = provider === 'facebook' ? fixture.facebookEndpointId : fixture.instagramEndpointId
  const accountId = provider === 'facebook' ? fixture.pageId : fixture.instagramAccountId
  const customerId = graphId()
  await importCommsMetaEvents(fixture.prisma, {
    endpointId,
    events: [metaEvent({ pageId: accountId }, {
      customerId, provider, text: 'Můžete mi poslat fakturu? díky', occurredAt: new Date(Date.now() - 60_000).toISOString(),
    })],
    mode: 'live',
  })
  const stream = await fixture.prisma.commsStream.findUniqueOrThrow({
    where: { endpointId_externalStreamId: { endpointId, externalStreamId: customerId } },
    include: { conversations: true, messages: true },
  })
  const conversation = await fixture.prisma.commsConversation.update({
    where: { id: stream.conversations[0]!.conversationId },
    data: { assignedUserId: fixture.memberId, automationPausedAt: new Date() },
  })
  return { customerId, streamId: stream.id, conversation, inboundId: stream.messages[0]!.id }
}

const upload = (fixture: MetaChannelFixture, mime: string, filename: string) => fixture.prisma.attachment.create({ data: {
  organizationId: fixture.organizationId, uploaderId: fixture.memberId, kind: 'file', mime, filename,
  sizeBytes: 9n, storageKey: `${fixture.organizationId}/${randomUUID()}`,
} })

const input = (
  fixture: MetaChannelFixture,
  target: Awaited<ReturnType<typeof openConversation>>,
  files: CommsMetaReplyInput['files'],
  body = 'Posílám fakturu a fotku.',
): CommsMetaReplyInput => ({
  organizationId: fixture.organizationId, conversationId: target.conversation.id, streamId: target.streamId,
  idempotencyKey: randomUUID(), body, expectedRevision: target.conversation.revision,
  expectedSendFenceRevision: target.conversation.sendFenceRevision, inReplyToMessageId: target.inboundId,
  author: { kind: 'person', userId: fixture.memberId }, authorize: async () => true, files,
})

const deps = (client: ReturnType<typeof fakeMetaClient>['client']) => ({
  encryptionSecret: META_TEST_ENCRYPTION, client, humanAgentTag: false,
})

databaseTest('a Facebook reply uploads its files first, then sends the words and each file under the send key', async () => {
  await withMetaChannel(async (fixture) => {
    const target = await openConversation(fixture)
    const invoice = await upload(fixture, 'application/pdf', 'faktura.pdf')
    const photo = await upload(fixture, 'image/jpeg', 'balik.jpg')
    let sends = 0
    const meta = fakeMetaClient({
      uploadAttachment: async (call) => ({ attachmentId: `att-${call.filename}` }),
      sendText: async () => ({ messageId: `m_text_${++sends}` }),
      sendAttachment: async () => ({ messageId: `m_file_${++sends}` }),
    })
    const reply = input(fixture, target, [
      { id: invoice.id, mime: invoice.mime, filename: invoice.filename, bytes: Buffer.from('%PDF-1.4\n') },
      { id: photo.id, mime: photo.mime, filename: photo.filename, bytes: Buffer.from('JPEG') },
    ])
    const result = await sendCommsMetaReply(fixture.prisma, reply, deps(meta.client))
    assert.equal(result.deliveryState, 'sent')
    assert.deepEqual(meta.callsTo('uploadAttachment').map((call) => (call.input as { type: string }).type), ['file', 'image'])
    assert.deepEqual(meta.calls.map((call) => call.name).filter((name) => name !== 'customerProfile'),
      ['uploadAttachment', 'uploadAttachment', 'sendText', 'sendAttachment', 'sendAttachment'])
    for (const call of meta.callsTo('sendAttachment')) {
      assert.equal((call.input as { metadata: string }).metadata, reply.idempotencyKey)
    }
    assert.deepEqual(meta.callsTo('sendAttachment').map((call) => (call.input as { attachmentId: string }).attachmentId),
      ['att-faktura.pdf', 'att-balik.jpg'])
    const row = await fixture.prisma.commsMessage.findUniqueOrThrow({ where: { id: result.messageId } })
    assert.equal(row.providerMessageId, 'm_text_1')
    assert.deepEqual(row.attachmentSummary, [
      { kind: 'file', attachmentId: invoice.id }, { kind: 'image', attachmentId: photo.id },
    ])
    const linked = await fixture.prisma.attachment.findMany({ where: { commsMessageId: row.id } })
    assert.equal(linked.length, 2)
  })
})

databaseTest('a file failing after the words went out is uncertain and never sent again', async () => {
  await withMetaChannel(async (fixture) => {
    const target = await openConversation(fixture)
    const invoice = await upload(fixture, 'application/pdf', 'faktura.pdf')
    const meta = fakeMetaClient({
      sendText: async () => ({ messageId: 'm_text_ok' }),
      sendAttachment: async () => { throw new MetaGraphError({ code: 'PROVIDER_REJECTED' }) },
    })
    const reply = input(fixture, target, [
      { id: invoice.id, mime: invoice.mime, filename: invoice.filename, bytes: Buffer.from('%PDF') },
    ])
    await assert.rejects(sendCommsMetaReply(fixture.prisma, reply, deps(meta.client)),
      (error: unknown) => error instanceof CommsMetaReplyError && error.code === 'DELIVERY_UNKNOWN')
    const row = await fixture.prisma.commsMessage.findUniqueOrThrow({ where: { clientRequestId: reply.idempotencyKey } })
    assert.equal(row.deliveryState, 'delivery_unknown')
    // The same key replays without calling Meta again.
    await sendCommsMetaReply(fixture.prisma, reply, deps(meta.client)).catch(() => undefined)
    assert.equal(meta.callsTo('sendText').length, 1)
  })
})

databaseTest('a refused upload fails the reply before anything reached the customer; Instagram refuses files', async () => {
  await withMetaChannel(async (fixture) => {
    const target = await openConversation(fixture)
    const invoice = await upload(fixture, 'application/pdf', 'faktura.pdf')
    const meta = fakeMetaClient({
      uploadAttachment: async () => { throw new MetaGraphError({ code: 'PROVIDER_REJECTED' }) },
    })
    const file = { id: invoice.id, mime: invoice.mime, filename: invoice.filename, bytes: Buffer.from('%PDF') }
    const reply = input(fixture, target, [file])
    await assert.rejects(sendCommsMetaReply(fixture.prisma, reply, deps(meta.client)),
      (error: unknown) => error instanceof CommsMetaReplyError && error.code === 'PROVIDER_REJECTED')
    const row = await fixture.prisma.commsMessage.findUniqueOrThrow({ where: { clientRequestId: reply.idempotencyKey } })
    assert.equal(row.deliveryState, 'failed')
    assert.equal(meta.callsTo('sendText').length, 0)

    const instagram = await openConversation(fixture, 'instagram')
    await assert.rejects(sendCommsMetaReply(fixture.prisma, input(fixture, instagram, [file]), deps(meta.client)),
      (error: unknown) => error instanceof CommsMetaReplyError && error.code === 'ATTACHMENTS_UNSUPPORTED')
  })
})
