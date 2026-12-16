import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import test from 'node:test'

import type { FileService } from '@nessie/runtime'

import { CommsTicketError } from '../src/services/comms/conversation-ticket-context.js'
import {
  createConversationTicket,
  listConversationTickets,
  taskClientConversation,
} from '../src/services/comms/conversation-tickets.js'
import { actor } from './comms-fixture.js'
import { withMetaFixture, type MetaFixture } from './comms-meta-fixture.js'

/*
 * A ticket created from a Clients conversation
 * (docs/standards/clients-conversation-tickets.md): only someone who handles
 * the conversation may create one, only on a project they may open; a retry
 * finishes the same ticket; a file is copied, never moved; and each side names
 * the other only to a reader who may read it.
 */

const databaseTest = process.env.DATABASE_URL ? test : test.skip

/** Copies are plain rows owned by the person, as `POST /api/v1/knowledge/uploads` would leave them. */
const fakeFiles = (fixture: MetaFixture) => {
  const copied: string[] = []
  const deleted: string[] = []
  const files = {
    copy: async (sourceId: string, input: { organizationId: string; uploaderId: string | null }) => {
      const source = await fixture.prisma.attachment.findUnique({ where: { id: sourceId } })
      if (!source || source.organizationId !== input.organizationId) return null
      const attachment = await fixture.prisma.attachment.create({ data: {
        organizationId: input.organizationId, uploaderId: input.uploaderId, filename: source.filename,
        kind: source.kind, mime: source.mime, sizeBytes: source.sizeBytes, storageKey: `copy-${randomUUID()}`,
      } })
      copied.push(attachment.id)
      return { attachment, bytesWritten: Number(source.sizeBytes) }
    },
    delete: async (id: string) => {
      deleted.push(id)
      return true
    },
  } as unknown as FileService
  return { files, copied, deleted }
}

const seed = async (fixture: MetaFixture) => {
  const { prisma, organizationId, teamId, facebookEndpointId: endpointId } = fixture
  const team = await prisma.team.findUniqueOrThrow({ where: { id: teamId }, select: { projectId: true } })
  const conversation = await prisma.commsConversation.create({ data: {
    organizationId, topic: 'Export', state: 'needs_reply',
  } })
  const stream = await prisma.commsStream.create({ data: {
    endpointId, externalStreamId: `psid-${randomUUID()}`, customerAddress: `psid-${randomUUID()}`,
    conversations: { create: { conversationId: conversation.id } },
  } })
  const message = await prisma.commsMessage.create({ data: {
    conversationId: conversation.id, streamId: stream.id, kind: 'inbound', occurredAt: new Date(),
    body: 'Export do PDF mi spadne u faktur nad 50 řádků, pls help asap',
  } })
  const screenshot = await prisma.attachment.create({ data: {
    organizationId, commsMessageId: message.id, filename: 'chyba.png', kind: 'image', mime: 'image/png',
    sizeBytes: 1024n, storageKey: `comms-${randomUUID()}`,
  } })
  await prisma.commsMessage.update({ where: { id: message.id }, data: {
    attachmentSummary: [{ kind: 'image', attachmentId: screenshot.id }],
  } })
  const board = await prisma.board.findFirstOrThrow({ where: { projectId: team.projectId, isDefault: true } })
    .catch(() => prisma.board.create({ data: {
      organizationId, projectId: team.projectId, name: 'Main', isDefault: true, position: 0,
    } }))
  return { conversationId: conversation.id, messageId: message.id, screenshotId: screenshot.id,
    projectId: team.projectId, boardId: board.id }
}

const ticketBody = (seeded: Awaited<ReturnType<typeof seed>>, extra: Record<string, unknown> = {}) => ({
  requestId: randomUUID(),
  projectId: seeded.projectId,
  title: 'Export to PDF fails for invoices over 50 lines',
  detail: '## Problem\nThe client cannot export large invoices.',
  ...extra,
})

databaseTest('a handler creates a linked ticket, its file is copied, and a retry finishes the same ticket', async () => {
  await withMetaFixture(async (fixture) => {
    const seeded = await seed(fixture)
    const { files, copied } = fakeFiles(fixture)
    const member = actor(fixture.organizationId, fixture.memberId, fixture.teamId)
    const body = ticketBody(seeded, {
      conversationAttachmentIds: [seeded.screenshotId],
      span: { fromMessageId: seeded.messageId, toMessageId: seeded.messageId },
    })
    const extras = { accessibleProjectIds: [seeded.projectId] }
    const created = await createConversationTicket({ prisma: fixture.prisma, fileService: files },
      member, seeded.conversationId, body, extras)
    assert.equal(created.taskId, body.requestId)

    const again = await createConversationTicket({ prisma: fixture.prisma, fileService: files },
      member, seeded.conversationId, body, extras)
    assert.equal(again.taskId, body.requestId)
    assert.equal(await fixture.prisma.task.count({ where: { id: body.requestId } }), 1)
    assert.equal(await fixture.prisma.commsConversationTicket.count({ where: { taskId: body.requestId } }), 1)

    // The conversation's own file stays where it is; the ticket holds a copy.
    assert.equal(copied.length, 1)
    const original = await fixture.prisma.attachment.findUniqueOrThrow({ where: { id: seeded.screenshotId } })
    assert.equal(original.taskId, null)
    const copy = await fixture.prisma.attachment.findUniqueOrThrow({ where: { id: copied[0]! } })
    assert.equal(copy.taskId, body.requestId)

    const link = await fixture.prisma.commsConversationTicket.findFirstOrThrow({ where: { taskId: body.requestId } })
    assert.equal(link.fromMessageId, seeded.messageId)
    assert.deepEqual(await taskClientConversation(fixture.prisma, member, body.requestId),
      { conversationId: seeded.conversationId, readable: true })
    const listed = await listConversationTickets(fixture.prisma, member, seeded.conversationId)
    assert.deepEqual(listed.tickets.map((ticket) => ticket.taskId), [body.requestId])
    assert.equal(listed.hidden, 0)
  })
})

databaseTest('someone who only reads the conversation cannot create from it, and another organisation learns nothing', async () => {
  await withMetaFixture(async (fixture, addOrganization) => {
    const seeded = await seed(fixture)
    const { files } = fakeFiles(fixture)
    // An organisation admin in the team reads every channel, but handles none of them.
    const reader = actor(fixture.organizationId, fixture.outsiderId, fixture.teamId)
    await assert.rejects(
      createConversationTicket({ prisma: fixture.prisma, fileService: files }, reader, seeded.conversationId,
        ticketBody(seeded), { accessibleProjectIds: [seeded.projectId] }),
      (error: unknown) => error instanceof CommsTicketError && error.status === 404,
    )

    const member = actor(fixture.organizationId, fixture.memberId, fixture.teamId)
    const body = ticketBody(seeded)
    await createConversationTicket({ prisma: fixture.prisma, fileService: files }, member, seeded.conversationId,
      body, { accessibleProjectIds: [seeded.projectId] })
    // The reader may open the conversation from the ticket; nobody elsewhere hears of it.
    assert.deepEqual(await taskClientConversation(fixture.prisma, reader, body.requestId),
      { conversationId: seeded.conversationId, readable: true })
    await fixture.prisma.commsEndpoint.updateMany({
      where: { organizationId: fixture.organizationId }, data: { grantRequired: true },
    })
    assert.equal(await taskClientConversation(fixture.prisma, reader, body.requestId), null)
    const other = await addOrganization()
    const stranger = actor(other.organizationId, other.adminId, other.teamId)
    assert.equal(await taskClientConversation(fixture.prisma, stranger, body.requestId), null)
    await assert.rejects(listConversationTickets(fixture.prisma, stranger, seeded.conversationId),
      (error: unknown) => error instanceof CommsTicketError && error.status === 404)
  })
})

databaseTest('a project the person may not open, and a file from elsewhere, are refused before anything is written', async () => {
  await withMetaFixture(async (fixture, addOrganization) => {
    const seeded = await seed(fixture)
    const { files, copied } = fakeFiles(fixture)
    const member = actor(fixture.organizationId, fixture.memberId, fixture.teamId)
    await assert.rejects(
      createConversationTicket({ prisma: fixture.prisma, fileService: files }, member, seeded.conversationId,
        ticketBody(seeded), { accessibleProjectIds: [] }),
      (error: unknown) => error instanceof CommsTicketError && error.code === 'PROJECT_NOT_FOUND',
    )
    const other = await addOrganization()
    const foreign = await fixture.prisma.attachment.create({ data: {
      organizationId: other.organizationId, filename: 'x.png', kind: 'image', mime: 'image/png', sizeBytes: 1n,
      storageKey: `foreign-${randomUUID()}`,
    } })
    await assert.rejects(
      createConversationTicket({ prisma: fixture.prisma, fileService: files }, member, seeded.conversationId,
        ticketBody(seeded, { conversationAttachmentIds: [foreign.id] }), { accessibleProjectIds: [seeded.projectId] }),
      (error: unknown) => error instanceof CommsTicketError && error.code === 'ATTACHMENT_NOT_FOUND',
    )
    assert.equal(copied.length, 0)
    const linkWhere = { conversationId: seeded.conversationId }
    const links = await fixture.prisma.commsConversationTicket.count({ where: linkWhere })
    assert.equal(links, 0)
  })
})
