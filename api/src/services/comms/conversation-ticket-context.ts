import type { PrismaClient } from '@prisma/client'
import {
  boardTaskPoolWhere,
  projectTaskVisibilityFor,
  projectTaskVisibilityWhere,
} from '@nessie/team-admin'
import { UserPreferencesSchema, type AuthorizedActionContext } from '@nessie/schemas'

import { loadCommsConversationAccess } from './access.js'
import { loadConversationContacts } from './conversation-contacts.js'
import type { ContactReadDeps } from './contacts/read.js'
import { loadCommsMessageAttachments } from './message-attachments.js'

/*
 * What a ticket draft reads (docs/standards/clients-conversation-tickets.md):
 * the conversation's recent messages, its files by name, its client, the
 * target board's types and the newest tickets on that board the person may
 * read. Every read is as the person; nothing here writes.
 */

export class CommsTicketError extends Error {
  constructor(readonly status: number, readonly code: string, message: string) {
    super(message)
    this.name = 'CommsTicketError'
  }
}

const MESSAGES_WITHOUT_ANCHOR = 60
const MESSAGES_BEFORE_ANCHOR = 20
const MESSAGES_AFTER_ANCHOR = 40
const MESSAGE_CHARS = 4_000
const TOTAL_CHARS = 24_000
const EXAMPLES = 5
const EXAMPLE_DETAIL_CHARS = 1_500

export type TicketContextMessage = {
  id: string
  from: 'client' | 'team' | 'note'
  at: string
  text: string
  /** Indexes into `files`. */
  files: number[]
}

export type TicketContextFile = {
  attachmentId: string
  messageId: string
  name: string
  contentType: string | null
}

export type TicketContext = {
  conversationId: string
  teamId: string
  organizationId: string
  board: { id: string; name: string }
  types: Array<{ id: string; name: string }>
  examples: Array<{ title: string; summary: string | null; type: string | null; description: string }>
  client: { name: string; company: string | null; stage: string | null } | null
  messages: TicketContextMessage[]
  files: TicketContextFile[]
  truncated: boolean
  fallbackLanguage: string
}

const notFound = () => new CommsTicketError(404, 'NOT_FOUND', 'Conversation not found.')

/**
 * The person may create tickets from this conversation: they handle every
 * channel it is on (`canNote`), and it belongs to their selected team.
 */
export const requireTicketableConversation = async (
  prisma: PrismaClient,
  actor: AuthorizedActionContext,
  conversationId: string,
) => {
  const access = await loadCommsConversationAccess(prisma, actor, conversationId)
  if (!access?.permissions.canNote) throw notFound()
  const teamIds = new Set(access.conversation.streams.map(({ stream }) => stream.endpoint.teamId))
  if (teamIds.size !== 1 || !actor.tenant.teamId || !teamIds.has(actor.tenant.teamId)) throw notFound()
  return { conversation: access.conversation, teamId: actor.tenant.teamId }
}

/** A board of the project the person may open; managed boards take no native tickets. */
export const requireTicketBoard = async (
  prisma: PrismaClient,
  input: { accessibleProjectIds: string[]; projectId: string; boardId?: string },
) => {
  if (!input.accessibleProjectIds.includes(input.projectId)) {
    throw new CommsTicketError(404, 'PROJECT_NOT_FOUND', 'Project not found.')
  }
  const board = await prisma.board.findFirst({
    where: {
      projectId: input.projectId,
      archivedAt: null,
      ...(input.boardId ? { id: input.boardId } : { isDefault: true }),
    },
    select: { id: true, name: true, isDefault: true, managedSourceId: true },
  })
  if (!board) throw new CommsTicketError(404, 'BOARD_NOT_FOUND', 'Board not found in this project.')
  if (board.managedSourceId) {
    throw new CommsTicketError(409, 'BOARD_MANAGED',
      'Create native tickets on a regular board; this board is managed by its source.')
  }
  return board
}

const isOrganizationAdmin = (actor: AuthorizedActionContext): boolean =>
  actor.actor.roles?.some((role) => role === 'owner' || role === 'admin') ?? false

/** The messages around the anchor, or the latest ones; bounded, newest kept first, sent oldest first. */
const loadMessages = async (
  prisma: PrismaClient,
  conversationId: string,
  anchorMessageId: string | undefined,
) => {
  const select = {
    id: true, kind: true, body: true, occurredAt: true, attachmentSummary: true,
  } as const
  const visible = { conversationId, providerDeletedAt: null }
  if (!anchorMessageId) {
    const latest = await prisma.commsMessage.findMany({
      where: visible, orderBy: [{ occurredAt: 'desc' }, { id: 'desc' }],
      take: MESSAGES_WITHOUT_ANCHOR + 1, select,
    })
    return { rows: latest.slice(0, MESSAGES_WITHOUT_ANCHOR), olderLeftOut: latest.length > MESSAGES_WITHOUT_ANCHOR }
  }
  const anchor = await prisma.commsMessage.findFirst({
    where: { ...visible, id: anchorMessageId }, select: { id: true, occurredAt: true },
  })
  if (!anchor) throw new CommsTicketError(404, 'MESSAGE_NOT_FOUND', 'Message not found in this conversation.')
  const [before, after] = await Promise.all([
    prisma.commsMessage.findMany({
      where: { ...visible, OR: [{ occurredAt: { lt: anchor.occurredAt } },
        { occurredAt: anchor.occurredAt, id: { lt: anchor.id } }] },
      orderBy: [{ occurredAt: 'desc' }, { id: 'desc' }], take: MESSAGES_BEFORE_ANCHOR + 1, select,
    }),
    prisma.commsMessage.findMany({
      where: { ...visible, OR: [{ occurredAt: { gt: anchor.occurredAt } },
        { occurredAt: anchor.occurredAt, id: { gte: anchor.id } }] },
      orderBy: [{ occurredAt: 'asc' }, { id: 'asc' }], take: MESSAGES_AFTER_ANCHOR, select,
    }),
  ])
  return {
    rows: [...after.reverse(), ...before.slice(0, MESSAGES_BEFORE_ANCHOR)],
    olderLeftOut: before.length > MESSAGES_BEFORE_ANCHOR,
  }
}

export const loadTicketContext = async (
  deps: { prisma: PrismaClient; contacts: ContactReadDeps },
  actor: AuthorizedActionContext,
  input: {
    conversationId: string
    projectId: string
    boardId?: string
    anchorMessageId?: string
    accessibleProjectIds: string[]
  },
): Promise<TicketContext> => {
  const { prisma } = deps
  const { conversation, teamId } = await requireTicketableConversation(prisma, actor, input.conversationId)
  const board = await requireTicketBoard(prisma, input)
  const visibility = await projectTaskVisibilityFor(prisma, {
    organizationId: actor.tenant.organizationId, teamId, userId: actor.actor.actorId,
    isOrganizationAdmin: isOrganizationAdmin(actor),
  })
  const [types, examples, loaded, contacts, user] = await Promise.all([
    prisma.taskType.findMany({
      where: { boardId: board.id, role: { not: 'epic' } },
      orderBy: { position: 'asc' }, select: { id: true, name: true },
    }),
    // Only tickets this person may read, so a draft never echoes one they cannot open.
    prisma.task.findMany({
      where: { AND: [
        { organizationId: actor.tenant.organizationId, projectId: input.projectId },
        boardTaskPoolWhere(board),
        projectTaskVisibilityWhere(visibility),
        { createdByUserId: { not: null }, agentId: null, archivedAt: null, detail: { not: null } },
        { NOT: { detail: '' } },
      ] },
      orderBy: [{ createdAt: 'desc' }, { id: 'desc' }], take: EXAMPLES,
      select: { title: true, purpose: true, detail: true, type: { select: { name: true } } },
    }),
    loadMessages(prisma, conversation.id, input.anchorMessageId),
    loadConversationContacts(deps.contacts, actor, [{
      id: conversation.id,
      streams: conversation.streams.map((link) => ({
        streamId: link.streamId, stream: { identityId: link.stream.identityId },
      })),
    }]),
    prisma.user.findUnique({ where: { id: actor.actor.actorId }, select: { preferences: true } }),
  ])
  const attachments = await loadCommsMessageAttachments(prisma, actor.tenant.organizationId, loaded.rows)
  // Newest first until the budget runs out, then oldest first for the model.
  let remaining = TOTAL_CHARS
  const kept: typeof loaded.rows = []
  for (const row of loaded.rows) {
    if (remaining <= 0) break
    kept.push(row)
    remaining -= Math.min(row.body.length, MESSAGE_CHARS)
  }
  const files: TicketContextFile[] = []
  const messages = kept.reverse().map((row): TicketContextMessage => {
    const own = (attachments.get(row.id) ?? []).flatMap((file) => file.id && file.name
      ? [{ attachmentId: file.id, messageId: row.id, name: file.name, contentType: file.contentType }] : [])
    const indexes = own.map((file) => files.push(file) - 1)
    return {
      id: row.id,
      from: row.kind === 'inbound' ? 'client' : row.kind === 'note' ? 'note' : 'team',
      at: row.occurredAt.toISOString(),
      text: row.body.slice(0, MESSAGE_CHARS),
      files: indexes,
    }
  })
  const contact = contacts.get(conversation.id) ?? null
  return {
    conversationId: conversation.id,
    teamId,
    organizationId: actor.tenant.organizationId,
    board: { id: board.id, name: board.name },
    types,
    examples: examples.map((task) => ({
      title: task.title ?? '',
      summary: task.purpose,
      type: task.type?.name ?? null,
      description: (task.detail ?? '').slice(0, EXAMPLE_DETAIL_CHARS),
    })),
    client: contact ? { name: contact.label, company: contact.company, stage: contact.stage } : null,
    messages,
    files,
    truncated: loaded.olderLeftOut || kept.length < loaded.rows.length,
    fallbackLanguage: UserPreferencesSchema.safeParse(user?.preferences).data?.language ?? 'en',
  }
}
