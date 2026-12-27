import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import test from 'node:test'
import { AT_REST_SECRET_PURPOSE, sealSecret } from '@nessie/comms-connect'
import { CommsMailboxReplyError, sendCommsMailboxReply, syncCommsMailboxEndpoint } from '@nessie/team-admin'
import type { ConnectedMailDeps } from '@nessie/team-admin'
import type { FileService } from '@nessie/runtime'
import { CommsEmailStartInputSchema } from '@nessie/schemas'
import { startHumanEmailConversation } from '../src/services/comms/email-start.js'
import { actor, enableCommsMonitor, withFixture } from './comms-fixture.js'

if (!process.env.DATABASE_URL) throw new Error('First-message tests require DATABASE_URL; refusing silent skip')
const encryptionSecret = 'comms-start-isolated-test-key'

test('first email sends once with owned bytes; the RFC reply returns to the same Clients conversation', async () => {
  await withFixture(async (f) => {
    await enableCommsMonitor(f)
    await f.prisma.commsEndpoint.update({ where: { id: f.endpointId }, data: { status: 'active' } })
    await f.prisma.mailboxConnectionCredential.create({ data: { connectionId: f.mailboxId,
      secretCiphertext: sealSecret(encryptionSecret, 'fixture-only-password', AT_REST_SECRET_PURPOSE.mailboxCredential) } })
    const file = await f.prisma.attachment.create({ data: { organizationId: f.organizationId,
      uploaderId: f.memberId, kind: 'file', mime: 'text/plain', filename: 'nabidka.txt', sizeBytes: 4n,
      storageKey: f.organizationId + '/' + randomUUID() } })
    const sent: Parameters<NonNullable<ConnectedMailDeps['sendMailbox']>>[1][] = []
    const sendMailbox: NonNullable<ConnectedMailDeps['sendMailbox']> = async (_endpoint, mail) => { sent.push(mail) }
    const fileService = { openStream: async (id: string) => {
      assert.equal(id, file.id)
      return { stream: (async function* () { yield Buffer.from('Ahoj') })() }
    } } as unknown as FileService
    const deps = { prisma: f.prisma, encryptionSecret, threadTokenSecret: 'fixture-thread-key', fileService, sendMailbox }
    const input = CommsEmailStartInputSchema.parse({ endpointId: f.endpointId, to: 'customer@example.test',
      subject: 'Nabídka', body: 'Ahoj, tady je nabídka.', attachmentIds: [file.id], idempotencyKey: randomUUID() })
    const receipt = await f.prisma.storageUsageEvent.create({ data: {
      organizationId: f.organizationId, teamId: randomUUID(), attachmentId: file.id,
      actorId: f.memberId, uploaderId: f.memberId, occurredAt: new Date(), operation: 'store', deltaBytes: 4n,
    } })
    await assert.rejects(startHumanEmailConversation(deps, actor(f.organizationId, f.memberId), input),
      { code: 'ATTACHMENTS_UNAVAILABLE' })
    assert.equal(sent.length, 0)
    await f.prisma.storageUsageEvent.update({ where: { id: receipt.id }, data: { teamId: f.teamId } })
    const result = await startHumanEmailConversation(deps, actor(f.organizationId, f.memberId), input)
    assert.equal(result.deliveryState, 'sent')
    assert.equal(sent.length, 1)
    assert.deepEqual(sent[0]!.to, [input.to])
    assert.equal(sent[0]!.inReplyTo, undefined)
    assert.equal(sent[0]!.text, input.body)
    assert.equal(sent[0]!.attachments?.[0]?.content.toString(), 'Ahoj')
    const replay = await startHumanEmailConversation(deps, actor(f.organizationId, f.memberId), input)
    assert.equal(replay.messageId, result.messageId)
    assert.equal(sent.length, 1, 'Replay reads the durable result rather than sending again')
    await assert.rejects(startHumanEmailConversation(deps, actor(f.organizationId, f.memberId), {
      ...input, to: 'another@example.test',
    }), { code: 'SEND_KEY_REUSED' })
    const outbound = await f.prisma.commsMessage.findUniqueOrThrow({ where: { clientRequestId: input.idempotencyKey } })
    assert.equal(outbound.replyToMessageId, null)
    const at = new Date().toISOString(), threadId = 'provider-thread-after-customer-reply'
    const remote = { id: threadId, earlierMessagesMayExist: false, messages: [{ id: 'customer-reply',
      messageId: 'customer-reply@example.test', threadId, from: input.to, to: ['help@example.test'], cc: [],
      subject: input.subject, receivedAt: at, body: 'Ano prosím', bodyFormat: 'text' as const,
      blockedRemoteContent: false, attachments: [], inReplyTo: outbound.rfcMessageId }] }
    await syncCommsMailboxEndpoint(f.prisma, { endpointId: f.endpointId, organizationId: f.organizationId,
      actorUserId: f.memberId, history: false, monitorOnly: true }, {
      encryptionSecret, threadTokenSecret: deps.threadTokenSecret, authorizeRead: async () => 'allowed',
      listThreads: async () => ({ items: [{ id: threadId, from: input.to, subject: input.subject,
        snippet: 'Ano prosím', receivedAt: at, unread: true, hasAttachments: false, messageCount: 1 }] }),
      readThread: async () => remote,
    })
    const inbound = await f.prisma.commsMessage.findFirstOrThrow({ where: { providerMessageId: 'customer-reply' } })
    assert.equal(inbound.conversationId, result.conversationId)
    assert.equal(inbound.streamId, result.streamId)
    const current = await f.prisma.commsConversation.findUniqueOrThrow({ where: { id: result.conversationId } })
    await sendCommsMailboxReply(f.prisma, { organizationId: f.organizationId, conversationId: result.conversationId,
      streamId: result.streamId, inReplyToMessageId: inbound.id, idempotencyKey: randomUUID(), body: 'Děkuji!',
      expectedRevision: current.revision, expectedSendFenceRevision: current.sendFenceRevision,
      author: { kind: 'person', userId: f.memberId }, authorize: async () => true,
    }, { encryptionSecret, sendMailbox })
    assert.equal(sent.length, 2)
    assert.equal(sent[1]!.inReplyTo, inbound.rfcMessageId)
  })
})

test('first email refuses another team, a revoked sending grant and an unowned attachment before transport', async () => {
  await withFixture(async (f) => {
    await enableCommsMonitor(f)
    await f.prisma.commsEndpoint.update({ where: { id: f.endpointId }, data: { status: 'active' } })
    let calls = 0
    const deps = { prisma: f.prisma, encryptionSecret, threadTokenSecret: 'fixture-thread-key',
      fileService: {} as FileService, sendMailbox: async () => { calls++ } }
    const input = CommsEmailStartInputSchema.parse({ endpointId: f.endpointId, to: 'customer@example.test',
      subject: 'Hello', body: 'Hello', idempotencyKey: randomUUID() })
    await assert.rejects(startHumanEmailConversation(deps, actor(f.organizationId, f.memberId, randomUUID()), input),
      { code: 'NOT_FOUND' })
    await assert.rejects(startHumanEmailConversation(deps, actor(f.organizationId, f.outsiderId), input),
      { code: 'NOT_FOUND' })
    await assert.rejects(startHumanEmailConversation(deps, actor(f.organizationId, f.memberId), {
      ...input, attachmentIds: [randomUUID()],
    }), { code: 'ATTACHMENTS_UNAVAILABLE' })
    await f.prisma.commsEndpointGrant.deleteMany({ where: { endpointId: f.endpointId } })
    await assert.rejects(startHumanEmailConversation(deps, actor(f.organizationId, f.memberId), input),
      CommsMailboxReplyError)
    assert.equal(calls, 0)
    assert.equal(await f.prisma.commsConversation.count({ where: { organizationId: f.organizationId } }), 1,
      'Refused attempts create no empty conversation')
  })
})
