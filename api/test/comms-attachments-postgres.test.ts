import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import test from 'node:test'
import Fastify from 'fastify'
import type { PrismaClient } from '@prisma/client'

import { canAccessAttachment } from '@nessie/dashboard'
import {
  claimCommsReply,
  CommsReplyAttachmentsError,
  commsReplySentFiles,
  settleCommsReply,
} from '@nessie/team-admin'

import { registerCustomerCommsMessageRoutes } from '../src/routes/customer-comms-messages.js'
import type { RouteDeps } from '../src/routes/types.js'
import { loadCommsLatestMessages } from '../src/services/comms/message-preview.js'
import { commsRouteDeps, enableCommsMonitor, withFixture, type CommsFixture } from './comms-fixture.js'

/*
 * A Clients message's files (docs/standards/clients-meta-channels.md →
 * "Files"): the wire the reader draws, the row preview of a wordless message,
 * the retry a channel's manager may ask for, who may read a file, and the
 * send claim that links a person's uploads to their reply.
 */

const databaseTest = process.env.DATABASE_URL ? test : test.skip
const ORIGIN = 'https://app.example.test'

const at = (minute: number) => new Date(Date.UTC(2026, 8, 28, 10, minute))

const storeFile = (prisma: PrismaClient, input: {
  organizationId: string; commsMessageId?: string | null; uploaderId?: string | null
  mime?: string; filename?: string; thumbnail?: boolean
}) => prisma.attachment.create({ data: {
  organizationId: input.organizationId,
  commsMessageId: input.commsMessageId ?? null,
  uploaderId: input.uploaderId ?? null,
  kind: 'image',
  mime: input.mime ?? 'image/png',
  filename: input.filename ?? 'cover.png',
  sizeBytes: 48_213n,
  storageKey: `${input.organizationId}/${randomUUID()}`,
  width: 1280,
  height: 960,
  ...(input.thumbnail ? {
    thumbnailKey: `${input.organizationId}/${randomUUID()}.thumb.webp`, thumbnailMime: 'image/webp',
    thumbnailSizeBytes: 4_096n, thumbnailWidth: 320, thumbnailHeight: 240, thumbnailStatus: 'ready',
  } : {}),
} })

const inbound = (fixture: CommsFixture, minute: number, fields: { body?: string; attachmentSummary?: unknown }) =>
  fixture.prisma.commsMessage.create({ data: {
    conversationId: fixture.conversationId, streamId: fixture.streamId, kind: 'inbound',
    occurredAt: at(minute), providerMessageId: `uid-${randomUUID()}`, body: fields.body ?? '',
    ...(fields.attachmentSummary ? { attachmentSummary: fields.attachmentSummary as object } : {}),
  } })

databaseTest('the reader is sent each file in order, and never a file of another message', async () => {
  await withFixture(async (fixture) => {
    const { prisma, organizationId } = fixture
    const message = await inbound(fixture, 0, { body: 'Tady je účtenka 🧾' })
    const other = await inbound(fixture, 1, {})
    const photo = await storeFile(prisma, { organizationId, commsMessageId: message.id, thumbnail: true })
    const elsewhere = await storeFile(prisma, { organizationId, commsMessageId: other.id })
    await prisma.commsMessage.update({ where: { id: message.id }, data: { attachmentSummary: [
      { kind: 'image', attachmentId: photo.id },
      { kind: 'file', fetch: 'failed' },
      { kind: 'share' },
      // Names a real file, but one linked to another message: shown as its kind only.
      { kind: 'image', attachmentId: elsewhere.id },
    ] } })
    const app = Fastify()
    registerCustomerCommsMessageRoutes(app, commsRouteDeps(fixture, fixture.memberId))
    try {
      const response = await app.inject({ method: 'GET', url: `/api/v1/comms/conversations/${fixture.conversationId}/messages` })
      assert.equal(response.statusCode, 200, response.body)
      const messages = (response.json() as { data: { messages: Array<{ id: string; attachments: unknown[] }> } })
        .data.messages
      const label = (kind: string, fetch: string | null = null) => ({
        kind, id: null, name: null, contentType: null, sizeBytes: null, downloadUrl: null,
        thumbnailUrl: null, width: null, height: null, fetch,
      })
      assert.deepEqual(messages.find((row) => row.id === message.id)?.attachments, [
        {
          kind: 'image', id: photo.id, name: 'cover.png', contentType: 'image/png', sizeBytes: '48213',
          downloadUrl: `/api/attachments/${photo.id}`, thumbnailUrl: `/api/attachments/${photo.id}/thumbnail`,
          // The preview's geometry, so the box is reserved at the painted size.
          width: 320, height: 240, fetch: null,
        },
        label('file', 'failed'),
        label('share'),
        label('image'),
      ])
      assert.deepEqual(messages.find((row) => row.id === other.id)?.attachments, [])
    } finally {
      await app.close()
    }
  })
})

databaseTest('a wordless latest message previews as what it carried', async () => {
  await withFixture(async (fixture) => {
    await inbound(fixture, 0, { body: 'Dobrý den' })
    await inbound(fixture, 1, { attachmentSummary: [{ kind: 'audio', fetch: 'pending' }, { kind: 'image' }] })
    const latest = (await loadCommsLatestMessages(fixture.prisma, [fixture.conversationId])).get(fixture.conversationId)
    assert.deepEqual(latest && { preview: latest.preview, attachment: latest.attachment },
      { preview: '(Voice message)', attachment: 'audio' })
    await inbound(fixture, 2, { body: 'a ještě fotka', attachmentSummary: [{ kind: 'image' }] })
    const worded = (await loadCommsLatestMessages(fixture.prisma, [fixture.conversationId])).get(fixture.conversationId)
    assert.equal(worded?.attachment, null, 'a message with words is previewed by its words')
  })
})

databaseTest('only a person who manages the channel retries a given-up file', async () => {
  await withFixture(async (fixture) => {
    const { prisma } = fixture
    const message = await inbound(fixture, 0, { attachmentSummary: [
      { kind: 'image', fetch: 'failed' }, { kind: 'share' },
    ] })
    const retry = async (userId: string) => {
      const app = Fastify()
      registerCustomerCommsMessageRoutes(app, {
        ...commsRouteDeps(fixture, userId),
        parseHeaderValue: (value: string | undefined) => value,
        isJsonContentType: () => true,
        allowedCorsOrigins: new Set([ORIGIN]),
        config: { mode: 'local' },
      } as unknown as RouteDeps)
      try {
        return await app.inject({
          method: 'POST', url: `/api/v1/comms/messages/${message.id}/attachments/retry`,
          headers: { origin: ORIGIN, 'content-type': 'application/json' }, payload: {},
        })
      } finally {
        await app.close()
      }
    }
    // Not in the conversation's team: the message does not exist for them.
    assert.equal((await retry(fixture.outsiderId)).statusCode, 404)
    // In the team, but not managing the channel.
    assert.equal((await retry(fixture.memberId)).statusCode, 403)
    await enableCommsMonitor(fixture)
    const allowed = await retry(fixture.memberId)
    assert.equal(allowed.statusCode, 200, allowed.body)
    assert.deepEqual((allowed.json() as { data: unknown }).data, { retried: 1 })
    const row = await prisma.commsMessage.findUniqueOrThrow({ where: { id: message.id } })
    assert.deepEqual(row.attachmentSummary, [{ kind: 'image', fetch: 'pending' }, { kind: 'share' }])
    const jobs = await prisma.queueJob.findMany({
      where: { idempotencyKey: { startsWith: `comms-attachments:${message.id}:retry:` } },
    })
    assert.equal(jobs.length, 1)
    assert.deepEqual(jobs[0]!.payload, { messageId: message.id })
    // Nothing failed any more: asking again queues nothing.
    assert.deepEqual((await retry(fixture.memberId)).json(), { data: { retried: 0 } })
    await prisma.queueJob.deleteMany({ where: { id: { in: jobs.map((job) => job.id) } } })
  })
})

databaseTest('a Clients file is read by the conversation\'s team alone, uploader or not', async () => {
  await withFixture(async (fixture) => {
    const { prisma, organizationId, teamId } = fixture
    const message = await inbound(fixture, 0, {})
    // Uploaded by someone outside the team, then sent: the shortcut is gone.
    const file = await storeFile(prisma, { organizationId, commsMessageId: message.id, uploaderId: fixture.outsiderId })
    const read = (userId: string, team = teamId) => canAccessAttachment(prisma, file, {
      organizationId, teamId: team, userId,
    })
    assert.equal(await read(fixture.memberId), true)
    assert.equal(await read(fixture.outsiderId), false)
    const otherTeam = await prisma.team.create({ data: {
      projectId: (await prisma.team.findUniqueOrThrow({ where: { id: teamId } })).projectId, name: 'Billing',
    } })
    await prisma.teamMember.create({ data: { teamId: otherTeam.id, userId: fixture.memberId } })
    assert.equal(await read(fixture.memberId, otherTeam.id), false, 'another selected team reads nothing')
  })
})

databaseTest('the send claim links the author\'s own uploads, and nothing else', async () => {
  await withFixture(async (fixture) => {
    const { prisma, organizationId, conversationId, streamId, endpointId, memberId } = fixture
    const replyingTo = await inbound(fixture, 0, { body: 'Pošlete mi prosím fakturu' })
    const conversation = () => prisma.commsConversation.findUniqueOrThrow({ where: { id: conversationId } })
    const claim = async (attachments: Array<{ id: string; mime: string }>, key = randomUUID()) => {
      const current = await conversation()
      return claimCommsReply(prisma, {
        organizationId, conversationId, streamId, endpointId, inReplyToMessageId: replyingTo.id,
        idempotencyKey: key, body: 'Posílám fakturu.', expectedRevision: current.revision,
        expectedSendFenceRevision: current.sendFenceRevision,
        author: { kind: 'person', userId: memberId }, attachments,
      })
    }
    const invoice = await storeFile(prisma, { organizationId, uploaderId: memberId, mime: 'application/pdf', filename: 'faktura.pdf' })
    const theirs = await storeFile(prisma, { organizationId, uploaderId: fixture.outsiderId })
    const avatar = await storeFile(prisma, { organizationId, uploaderId: memberId })
    await prisma.user.update({ where: { id: memberId }, data: { avatarAttachmentId: avatar.id } })

    for (const refused of [theirs, avatar]) {
      await assert.rejects(claim([{ id: invoice.id, mime: invoice.mime }, { id: refused.id, mime: refused.mime }]),
        CommsReplyAttachmentsError)
    }
    assert.equal(await prisma.commsMessage.count({ where: { conversationId, kind: 'outbound' } }), 0,
      'a refused claim wrote nothing')
    assert.equal((await prisma.attachment.findUniqueOrThrow({ where: { id: invoice.id } })).commsMessageId, null)

    const key = randomUUID()
    assert.equal(await claim([{ id: invoice.id, mime: invoice.mime }], key), 'claimed')
    const reply = await prisma.commsMessage.findUniqueOrThrow({ where: { clientRequestId: key } })
    assert.deepEqual(reply.attachmentSummary, [{ kind: 'file', attachmentId: invoice.id }])
    assert.equal((await prisma.attachment.findUniqueOrThrow({ where: { id: invoice.id } })).commsMessageId, reply.id)
    assert.ok(commsReplySentFiles(reply.attachmentSummary, [invoice.id]))
    assert.ok(!commsReplySentFiles(reply.attachmentSummary, []), 'a replay must name the same files')

    // The reply failed: "Edit and try again" sends the same file under a new key.
    await prisma.$transaction((tx) => settleCommsReply(tx, { clientRequestId: key, deliveryState: 'failed' }))
    const again = randomUUID()
    assert.equal(await claim([{ id: invoice.id, mime: invoice.mime }], again), 'claimed')
    const retried = await prisma.commsMessage.findUniqueOrThrow({ where: { clientRequestId: again } })
    assert.equal((await prisma.attachment.findUniqueOrThrow({ where: { id: invoice.id } })).commsMessageId, retried.id)
    await prisma.user.update({ where: { id: memberId }, data: { avatarAttachmentId: null } })
  })
})
