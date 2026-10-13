import type { PrismaClient } from '@prisma/client'
import { z } from 'zod'
import { CommsSenderRequestSchema, ClientsEmailRequestSchema, PERSON_MESSAGE_AUTHORSHIP,
  detectSecrets, parseAgentId, type AuthorizedActionContext } from '@nessie/schemas'
import { authorizeCommsMailboxAgent, bindCommsRoomAgent, ensureCommsConversationThread, findChannelResponder } from '@nessie/team-admin'
import { loadCommsSenderScope } from './sender-scope.js'
import { loadCommsConversationAccess } from './access.js'
import { createThreadMessage } from '../message-create.js'

export class CommsSenderRequestError extends Error {
  constructor(readonly status: number, readonly code: string, message: string) { super(message) }
}
const refuse = (code: string, message: string): never => { throw new CommsSenderRequestError(409, code, message) }

/** Prepare replies through the ordinary human-message transaction and its durable wake. */
export const requestCommsSenderReply = async (
  prisma: PrismaClient, actor: AuthorizedActionContext, anchorId: string, identityId: string,
  input: z.infer<typeof CommsSenderRequestSchema>,
) => {
  const scope = await loadCommsSenderScope(prisma, actor, anchorId, identityId, input.endpointId)
  if (!scope?.anchor.permissions.canNote) return null
  if (detectSecrets(input.content).length) throw new CommsSenderRequestError(422, 'SECRET_INTERCEPTED',
    'Save credentials through Secrets instead.')
  const anchor = scope.anchor.conversation
  const endpoint = anchor.streams[0]!.stream.endpoint
  const responder = await findChannelResponder(prisma, endpoint.id)
  if (!responder) refuse('NO_RESPONDER', 'Choose an agent on this email channel first.')
  const agentId = responder!.agentId
  const previousThread = anchor.agentThreadId ? await prisma.thread.findUnique({
    where: { id: anchor.agentThreadId }, select: { agentId: true },
  }) : null
  if (previousThread && previousThread.agentId !== agentId) refuse('AGENT_CHANGED',
    'The agent on this conversation changed. Open its activity to continue.')
  const previous = anchor.agentThreadId ? await prisma.message.findFirst({ where: {
    threadId: anchor.agentThreadId, clientMessageId: input.clientMessageId,
  } }) : null
  const stored = ClientsEmailRequestSchema.safeParse((previous?.metadata as Record<string, unknown> | null)?.clientsEmailRequest)
  if (stored.success && stored.data.identityId !== identityId) refuse('SEND_KEY_REUSED', 'This request belongs to another sender.')
  if (previous && (previous.userId !== actor.actor.actorId || previous.content !== input.content || !stored.success)) {
    refuse('SEND_KEY_REUSED', 'This request key belongs to another instruction.')
  }
  const rows = await prisma.commsMessage.findMany({ where: {
    conversation: scope.where, kind: 'inbound', providerDeletedAt: null, streamId: { not: null },
    ...(previous && stored.success ? { id: { in: stored.data.references.map((reference) => reference.messageId) } }
      : input.selection.kind === 'selected' ? { id: { in: input.selection.messageIds } } : {}),
  }, orderBy: [{ occurredAt: 'asc' }, { id: 'asc' }], take: 201,
  select: { id: true, conversationId: true, streamId: true } })
  if (!rows.length) refuse('NO_EMAILS', 'There are no emails in this selection.')
  if (rows.length > 200) refuse('SELECTION_TOO_LARGE', 'Select up to 200 emails for one request.')
  if (input.selection.kind === 'selected' && (rows.length !== input.selection.messageIds.length
    || rows.some((row) => !input.selection.messageIds.includes(row.id)))) {
    refuse('SELECTION_CHANGED', 'Some selected emails are no longer available.')
  }
  const sources = await Promise.all([...new Set(rows.map((row) => row.conversationId))]
    .map((id) => loadCommsConversationAccess(prisma, actor, id)))
  if (sources.some((source) => !source?.permissions.canNote)) return null
  const endpointIds = [...new Set(sources.flatMap((source) => source?.conversation.streams.map(({ stream }) => stream.endpointId) ?? []))]
  for (const endpointId of endpointIds) if (!await authorizeCommsMailboxAgent(prisma, { endpointId, agentId })) {
    refuse('AGENT_SOURCE_UNAVAILABLE', 'This agent cannot read every selected mailbox. Select emails from an available mailbox.')
  }
  const ordered = input.selection.kind === 'selected'
    ? input.selection.messageIds.map((id) => rows.find((row) => row.id === id)!) : rows
  const clientsEmailRequest = ClientsEmailRequestSchema.parse({ identityId,
    references: ordered.map((row) => ({ conversationId: row.conversationId, streamId: row.streamId, messageId: row.id })),
  })
  const { threadId } = await prisma.$transaction(async (tx) => {
    await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${endpoint.id}))`
    const current = await findChannelResponder(tx, endpoint.id)
    if (current?.agentId !== agentId) refuse('AGENT_CHANGED', 'The channel agent changed. Try again.')
    const result = await ensureCommsConversationThread(tx, { conversation: anchor, endpoint, agentId,
      customerLabel: scope.identity.senderKey })
    await bindCommsRoomAgent(tx, { channelId: result.room.id, agentId })
    return result
  })
  const result = await createThreadMessage(prisma, { content: input.content, threadId,
    userId: actor.actor.actorId, actorContext: actor, authorship: PERSON_MESSAGE_AUTHORSHIP,
    clientMessageId: input.clientMessageId, clientsEmailRequest,
    agentMentions: [{ agentId: parseAgentId(agentId), type: 'agent' }],
  })
  if (result.kind !== 'created' && result.kind !== 'replayed') refuse('REQUEST_UNAVAILABLE', 'The request could not be posted.')
  const thread = await prisma.thread.findUniqueOrThrow({ where: { id: threadId }, include: { channel: true } })
  return { result, thread, threadId, messageId: result.message.id }
}
