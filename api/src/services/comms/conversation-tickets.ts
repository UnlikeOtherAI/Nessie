import { Prisma, type PrismaClient } from '@prisma/client'
import {
  projectTaskVisibilityFor,
  projectTaskVisibilityWhere,
  type CreateProjectTaskInput,
} from '@nessie/team-admin'
import { attributionFromActorContext, type FileService } from '@nessie/runtime'
import { TriageState } from '@nessie/schemas'
import type {
  AuthorizedActionContext,
  CommsConversationTickets,
  CreateCommsConversationTicket,
  TaskClientConversation,
} from '@nessie/schemas'

import { currentTicketSources } from './ticket-report-sources.js'
import { isGuestActor } from '../../lib/guest-api-access.js'
import { createHumanTask } from '../tasks.js'
import { loadCommsConversationAccess } from './access.js'
import { CommsTicketError, requireTicketableConversation, requireTicketBoard } from './conversation-ticket-context.js'
import { storedCommsAttachments } from './message-attachments.js'

/*
 * A ticket created from a Clients conversation
 * (docs/standards/clients-conversation-tickets.md). The ticket is made by the
 * one create every door calls; this adds the source check, copies of the files
 * the person ticked and the link row. Each side names the other only to a
 * reader who may read it.
 */

export type ConversationTicketDeps = { prisma: PrismaClient; fileService: FileService }

type CreateExtras = Pick<CreateProjectTaskInput, 'embedding' | 'origin' | 'parentReadable' | 'rosterDeps'> & {
  accessibleProjectIds: string[]
}

const isOrganizationAdmin = (actor: AuthorizedActionContext): boolean =>
  actor.actor.roles?.some((role) => role === 'owner' || role === 'admin') ?? false

/** The conversation's own files among those asked for; any other id is refused. */
const conversationFiles = async (
  prisma: PrismaClient,
  organizationId: string,
  conversationId: string,
  attachmentIds: readonly string[],
) => {
  if (attachmentIds.length === 0) return []
  const wanted = [...new Set(attachmentIds)]
  const files = await prisma.attachment.findMany({
    where: { id: { in: wanted }, organizationId, commsMessageId: { not: null } },
    select: { id: true, commsMessageId: true },
  })
  const messages = await prisma.commsMessage.findMany({
    where: { conversationId, id: { in: files.flatMap((file) => file.commsMessageId ?? []) } },
    select: { id: true, attachmentSummary: true },
  })
  const summaryOf = new Map(messages.map((message) => [message.id, message.attachmentSummary]))
  // Only a file its message in this conversation still names is the conversation's to copy.
  const named = files.filter((file) => file.commsMessageId && summaryOf.has(file.commsMessageId)
    && storedCommsAttachments(summaryOf.get(file.commsMessageId)).some((entry) => entry.attachmentId === file.id))
  if (named.length !== wanted.length) {
    throw new CommsTicketError(404, 'ATTACHMENT_NOT_FOUND', 'A file is not part of this conversation.')
  }
  return named.map((file) => file.id)
}

const linkRow = (tx: Prisma.TransactionClient | PrismaClient, input: {
  organizationId: string; conversationId: string; taskId: string; userId: string
  span?: CreateCommsConversationTicket['span']
}) => tx.commsConversationTicket.createMany({
  skipDuplicates: true,
  data: {
    organizationId: input.organizationId,
    conversationId: input.conversationId,
    taskId: input.taskId,
    fromMessageId: input.span?.fromMessageId ?? null,
    toMessageId: input.span?.toMessageId ?? null,
    createdByUserId: input.userId,
  },
})

export const createConversationTicket = async (
  deps: ConversationTicketDeps,
  actor: AuthorizedActionContext,
  conversationId: string,
  body: CreateCommsConversationTicket,
  extras: CreateExtras,
): Promise<{ taskId: string }> => {
  const { prisma, fileService } = deps
  const organizationId = actor.tenant.organizationId
  const userId = actor.actor.actorId
  await requireTicketableConversation(prisma, actor, conversationId)
  await requireTicketBoard(prisma, { ...extras, projectId: body.projectId, boardId: body.boardId })

  // A retry of the same create by the same person finishes it, never a second ticket.
  const existing = await prisma.task.findUnique({
    where: { id: body.requestId },
    select: { organizationId: true, createdByUserId: true,
      clientConversations: { select: { conversationId: true, reportMessageId: true } } },
  })
  if (existing) {
    if (existing.organizationId !== organizationId || existing.createdByUserId !== userId
      || existing.clientConversations.some(link => link.reportMessageId || link.conversationId !== conversationId)) {
      throw new CommsTicketError(409, 'REQUEST_CONFLICT', 'This request belongs to another ticket.')
    }
    await linkRow(prisma, { organizationId, conversationId, taskId: body.requestId, userId, span: body.span })
    return { taskId: body.requestId }
  }

  const sources = await conversationFiles(prisma, organizationId, conversationId, body.conversationAttachmentIds ?? [])
  const attribution = attributionFromActorContext(actor)
  const copies: string[] = []
  try {
    for (const sourceId of sources) {
      // A copy answers to the ticket; the conversation's own file keeps its own readers.
      // Accounted like the person's own ticket uploads (`POST /api/v1/knowledge/uploads`).
      const copied = await fileService.copy(sourceId, { organizationId, uploaderId: userId, scope: {}, attribution })
      if (!copied) throw new CommsTicketError(404, 'ATTACHMENT_NOT_FOUND', 'A file is no longer stored.')
      copies.push(copied.attachment.id)
    }
    const result = await createHumanTask(prisma, {
      id: body.requestId,
      actorContext: actor,
      organizationId,
      createdByUserId: userId,
      title: body.title,
      purpose: body.purpose,
      detail: body.detail,
      projectId: body.projectId,
      boardId: body.boardId,
      priority: body.priority,
      dueDate: body.dueDate,
      assigneeUserId: body.assigneeUserId,
      labelIds: body.labelIds,
      typeId: body.typeId,
      parentTaskId: body.parentTaskId,
      parentReadable: extras.parentReadable,
      attachmentIds: [...(body.attachmentIds ?? []), ...copies],
      embedding: extras.embedding,
      origin: extras.origin,
      rosterDeps: extras.rosterDeps,
    })
    if ('error' in result) throw new CommsTicketError(400, result.error, 'The ticket could not be created.')
    await linkRow(prisma, { organizationId, conversationId, taskId: body.requestId, userId, span: body.span })
    return { taskId: body.requestId }
  } catch (error) {
    // A copy whose ticket was not created is removed with its accounting.
    await Promise.all(copies.map((id) => fileService.delete(id, organizationId, attribution).catch(() => false)))
    if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2002') {
      const saved = await prisma.task.findUnique({ where: { id: body.requestId }, select: { createdByUserId: true } })
      if (saved?.createdByUserId === userId) {
        await linkRow(prisma, { organizationId, conversationId, taskId: body.requestId, userId, span: body.span })
        return { taskId: body.requestId }
      }
    }
    throw error
  }
}

const ticketVisibility = (prisma: PrismaClient, actor: AuthorizedActionContext) => projectTaskVisibilityFor(prisma, {
  organizationId: actor.tenant.organizationId, teamId: actor.tenant.teamId ?? '',
  userId: actor.actor.actorId, isOrganizationAdmin: isOrganizationAdmin(actor),
})

/** The conversation's tickets this reader may open, and how many others there are. */
export const listConversationTickets = async (
  prisma: PrismaClient,
  actor: AuthorizedActionContext,
  conversationId: string,
): Promise<CommsConversationTickets> => {
  const access = await loadCommsConversationAccess(prisma, actor, conversationId)
  if (!access || !actor.tenant.teamId) throw new CommsTicketError(404, 'NOT_FOUND', 'Conversation not found.')
  const links: { taskId: string | null; triage: string | null }[] = []
  const seen = new Set<string>()
  let cursor: { id: string } | undefined
  while (links.length < 50) {
    const batch = await prisma.commsConversationTicket.findMany({
      where: { conversationId, organizationId: actor.tenant.organizationId, taskId: { not: null } },
      orderBy: [{ createdAt: 'desc' }, { id: 'desc' }], take: 100, cursor, skip: cursor ? 1 : 0,
      select: { id: true, conversationId: true, reportMessageId: true, taskId: true, triage: true },
    })
    const sources = await currentTicketSources(prisma, actor.tenant.organizationId, actor.tenant.teamId, batch)
    for (const link of batch) {
      if (!link.taskId || !sources.current(link) || seen.has(link.taskId)) continue
      seen.add(link.taskId)
      links.push(link)
      if (links.length === 50) break
    }
    if (batch.length < 100) break
    cursor = { id: batch[batch.length - 1]!.id }
  }
  if (links.length === 0) return { tickets: [], hidden: 0 }
  const readable = await prisma.task.findMany({
    where: { AND: [
      { id: { in: links.map((link) => link.taskId!) }, organizationId: actor.tenant.organizationId },
      projectTaskVisibilityWhere(await ticketVisibility(prisma, actor)),
    ] },
    select: { id: true, projectId: true, title: true, status: true },
  })
  const byId = new Map(readable.map((task) => [task.id, task]))
  const tickets = links.flatMap((link) => {
    const task = byId.get(link.taskId!)
    return task ? [{ taskId: task.id, projectId: task.projectId, title: task.title ?? '', status: task.status,
      ...(link.triage ? { triage: TriageState.parse(link.triage) } : {}) }] : []
  })
  return { tickets, hidden: links.length - tickets.length }
}

/** A ticket detail the reader already may read, with the conversation it came from. */
export const withClientConversation = async <T extends { id: string }>(
  prisma: PrismaClient,
  actor: AuthorizedActionContext,
  task: T,
) => {
  if (isGuestActor(actor)) return { ...task, clientConversation: null }
  const links = await prisma.commsConversationTicket.findMany({
    where: { taskId: task.id, organizationId: actor.tenant.organizationId, reportMessageId: { not: null } },
    orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
    select: { conversationId: true, reportMessageId: true, reportSummary: true, triage: true },
  })
  if (!links.length) return { ...task, clientConversation: await taskClientConversation(prisma, actor, task.id) }
  type Source = { conversationId: string; channel: string; summaries: string[] }
  const sources: Source[] = []
  const reports = await currentTicketSources(prisma, actor.tenant.organizationId, actor.tenant.teamId, links)
  const conversations = new Map<string, Source | null>()
  for (const link of links) {
    const { conversationId, reportSummary } = link
    if (!conversations.has(conversationId)) conversations.set(conversationId, null)
    // A readable conversation may also contain withdrawn reports.
    const channel = reports.channel(link)
    if (channel === null) continue
    const source: Source = conversations.get(conversationId) ?? { conversationId, channel, summaries: [] }
    if (reportSummary) source.summaries.push(reportSummary)
    conversations.set(conversationId, source)
  }
  for (const source of conversations.values()) {
    if (source && actor.actor.actorType === 'user'
      && await loadCommsConversationAccess(prisma, actor, source.conversationId)) sources.push(source)
  }
  const restricted = conversations.size - sources.length
  return { ...task, clientConversation: null, supportSources: {
    sources, restricted, triage: TriageState.parse(links[0]!.triage),
  } }
}

/** On a ticket the reader already may read: where it came from, and whether they may open that. */
export const taskClientConversation = async (
  prisma: PrismaClient,
  actor: AuthorizedActionContext,
  taskId: string,
): Promise<TaskClientConversation | null> => {
  const link = await prisma.commsConversationTicket.findFirst({
    where: { taskId, reportMessageId: null }, select: { conversationId: true, organizationId: true },
  })
  if (!link || link.organizationId !== actor.tenant.organizationId) return null
  const readable = actor.actor.actorType === 'user'
    && Boolean(await loadCommsConversationAccess(prisma, actor, link.conversationId))
  return readable ? { conversationId: link.conversationId, readable } : null
}
