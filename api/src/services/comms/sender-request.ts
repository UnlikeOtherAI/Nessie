import type { PrismaClient } from '@prisma/client'
import { z } from 'zod'
import { CommsSenderRequestSchema, ClientsEmailRequestSchema, PERSON_MESSAGE_AUTHORSHIP,
  detectSecrets, parseAgentId, type AuthorizedActionContext } from '@nessie/schemas'
import { prepareCommsMailboxAgentAuthority, type CommsSourceAuthorityDeps,
  bindCommsRoomAgent, ensureCommsConversationThread,
  findChannelResponder } from '@nessie/team-admin'
import { loadCommsSenderScope } from './sender-scope.js'
import { loadCommsConversationAccess } from './access.js'
import { createThreadMessage } from '../message-create.js'

export class CommsSenderRequestError extends Error {
  constructor(readonly status: number, readonly code: string, message: string) { super(message) }
}
function refuse(code: string, message: string): never { throw new CommsSenderRequestError(409, code, message) }

/** Prepare replies through the ordinary human-message transaction and its durable wake. */
export const requestCommsSenderReply = async (
  prisma: PrismaClient, actor: AuthorizedActionContext, anchorId: string, identityId: string,
  input: z.infer<typeof CommsSenderRequestSchema>,
  identityDirectory?: import('../uoa-identity-directory.js').UoaIdentityDirectory,
  sourceAuthority: CommsSourceAuthorityDeps = {},
) => {
  const scope = await loadCommsSenderScope(prisma, actor, anchorId, identityId, input.endpointId)
  if (!scope) return null
  if (detectSecrets(input.content).length) throw new CommsSenderRequestError(422, 'SECRET_INTERCEPTED',
    'Save credentials through Secrets instead.')
  const threads = await prisma.commsConversation.findMany({ where: scope.where, select: { agentThreadId: true } })
  const previous = await prisma.message.findFirst({ where: { clientMessageId: input.clientMessageId,
    threadId: { in: threads.flatMap((row) => row.agentThreadId ? [row.agentThreadId] : []) } } })
  const stored = ClientsEmailRequestSchema.safeParse(
    (previous?.metadata as Record<string, unknown> | null)?.clientsEmailRequest,
  )
  if (previous && (previous.userId !== actor.actor.actorId || previous.content !== input.content || !stored.success
    || stored.data.identityId !== identityId || stored.data.selectionKind !== input.selection.kind
    || input.selection.kind === 'selected' && JSON.stringify(stored.data.references.map((item) => item.messageId))
      !== JSON.stringify(input.selection.messageIds)
    || input.agentEndpointId && stored.data.agentEndpointId !== input.agentEndpointId)) {
    refuse('SEND_KEY_REUSED', 'This request key belongs to another instruction.')
  }
  if (previous && stored.success) {
    // Recover an already committed instruction even if the responder or selected email changed afterwards.
    const thread = await prisma.thread.findUniqueOrThrow({ where: { id: previous.threadId },
      include: { channel: true } })
    return { result: { kind: 'replayed' as const }, thread, threadId: previous.threadId, messageId: previous.id }
  }
  const rows = await prisma.commsMessage.findMany({ where: {
    conversation: scope.where, kind: 'inbound', providerDeletedAt: null, streamId: { not: null },
    ...(previous && stored.success ? { id: { in: stored.data.references.map((reference) => reference.messageId) } }
      : input.selection.kind === 'selected' ? { id: { in: input.selection.messageIds } } : {}),
  }, orderBy: [{ occurredAt: 'asc' }, { id: 'asc' }], take: 201,
  select: { id: true, conversationId: true, streamId: true, stream: { select: { endpointId: true } } } })
  if (!rows.length) refuse('NO_EMAILS', 'There are no emails in this selection.')
  if (rows.length > 200) refuse('SELECTION_TOO_LARGE', 'Select up to 200 emails for one request.')
  if (input.selection.kind === 'selected') {
    const messageIds = input.selection.messageIds
    if (rows.length !== messageIds.length || rows.some((row) => !messageIds.includes(row.id)))
      refuse('SELECTION_CHANGED', 'Some selected emails are no longer available.')
  }
  const ordered = input.selection.kind === 'selected'
    ? input.selection.messageIds.map((id) => rows.find((row) => row.id === id)!) : rows
  const sources = await Promise.all([...new Set(rows.map((row) => row.conversationId))]
    .map((id) => loadCommsConversationAccess(prisma, actor, id)))
  if (sources.some((source) => !source?.permissions.canNote)) return null
  const endpointIds = [...new Set(rows.map((row) => row.stream!.endpointId))]
  const workingEndpointId = input.agentEndpointId
    ?? (stored.success ? stored.data.agentEndpointId : ordered[0]!.stream!.endpointId)
  if (!endpointIds.includes(workingEndpointId))
    refuse('AGENT_SOURCE_UNAVAILABLE', 'Choose an agent on a selected mailbox.')
  const responder = await findChannelResponder(prisma, workingEndpointId)
  if (!responder) refuse('NO_RESPONDER', 'Choose an agent on this email channel first.')
  const agentId = responder!.agentId
  const authorities = await Promise.all(endpointIds.map(endpointId =>
    prepareCommsMailboxAgentAuthority(prisma, { endpointId, agentId }, sourceAuthority)))
  for (const authority of authorities) if (await authority(prisma) !== 'allowed') {
    refuse('AGENT_SOURCE_UNAVAILABLE', 'This agent cannot read every selected mailbox. Select emails from an available mailbox.')
  }
  const oldest = await prisma.commsConversation.findFirstOrThrow({ where: { AND: [scope.where,
    { streams: { some: { stream: { endpointId: workingEndpointId } } } }] },
  orderBy: [{ createdAt: 'asc' }, { id: 'asc' }], select: { id: true } })
  const owner = await loadCommsConversationAccess(prisma, actor, oldest.id)
  if (!owner?.permissions.canNote) return null
  const endpoint = owner.conversation.streams
    .find(({ stream }) => stream.endpointId === workingEndpointId)!.stream.endpoint
  const clientsEmailRequest = ClientsEmailRequestSchema.parse({ identityId, agentEndpointId: workingEndpointId,
    selectionKind: input.selection.kind,
    references: ordered.map((row) => ({
      conversationId: row.conversationId, streamId: row.streamId, messageId: row.id,
    })),
  })
  const { threadId } = await prisma.$transaction(async (tx) => {
    await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${endpoint.id}))`
    if ((await findChannelResponder(tx, endpoint.id))?.agentId !== agentId)
      refuse('AGENT_CHANGED', 'The channel agent changed.')
    for (const authority of authorities) if (await authority(tx) !== 'allowed') {
      refuse('AGENT_SOURCE_UNAVAILABLE', 'The agent’s channel access changed. Try again.')
    }
    const current = await tx.commsConversation.findUniqueOrThrow({ where: { id: oldest.id } })
    const result = await ensureCommsConversationThread(tx, { conversation: current, endpoint, agentId,
      customerLabel: scope.identity.senderKey })
    await bindCommsRoomAgent(tx, { channelId: result.room.id, agentId })
    return result
  })
  const result = await createThreadMessage(prisma, { identityDirectory, content: input.content, threadId,
    userId: actor.actor.actorId, actorContext: actor, authorship: PERSON_MESSAGE_AUTHORSHIP,
    clientMessageId: input.clientMessageId, clientsEmailRequest,
    agentMentions: [{ agentId: parseAgentId(agentId), type: 'agent' }],
  })
  if (result.kind !== 'created' && result.kind !== 'replayed')
    refuse('REQUEST_UNAVAILABLE', 'The request could not be posted.')
  const thread = await prisma.thread.findUniqueOrThrow({ where: { id: threadId }, include: { channel: true } })
  return { result, thread, threadId, messageId: result.message.id }
}
