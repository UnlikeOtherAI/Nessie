import type { Prisma, PrismaClient } from '@prisma/client'
import type { CommsAgentMode } from '@nessie/schemas'
import { z } from 'zod'

/*
 * What a customer's wake tells the channel's agent
 * (docs/plans/2026-09-28-comms/meta-channel-agents.md §6). The kickoff is a
 * `system` message carrying `metadata.clientsKickoff.conversationId`, and its
 * text is built from the record — the channel, the conversation, the role —
 * never from what the customer wrote: the agent reads that itself, through
 * `clients_read`, where it is quoted and framed. It is built again when its
 * run starts, because a wake that pended behind another run may drain after
 * the role changed.
 */

const ClientsKickoffMetadataSchema = z.object({
  clientsKickoff: z.object({ conversationId: z.string().uuid() }),
})

/** The conversation a kickoff wakes the agent for, or null for any other message. */
export const clientsKickoffConversationId = (metadata: Prisma.JsonValue | null | undefined): string | null => {
  const parsed = ClientsKickoffMetadataSchema.safeParse(metadata)
  return parsed.success ? parsed.data.clientsKickoff.conversationId : null
}

export const clientsKickoffMetadata = (conversationId: string): Prisma.InputJsonValue =>
  ({ clientsKickoff: { conversationId } })

const PROVIDER_NAMES: Readonly<Record<string, string>> = { facebook: 'Facebook', instagram: 'Instagram' }

export type ClientsKickoffFacts = {
  conversationId: string
  endpointLabel: string
  provider: string
  mode: CommsAgentMode | null
}

export const renderClientsReplyKickoff = (facts: ClientsKickoffFacts): string => [
  `A customer wrote to ${facts.endpointLabel} on ${PROVIDER_NAMES[facts.provider] ?? facts.provider}.`,
  `Conversation: ${facts.conversationId}`,
  'Read it with clients_read and answer with clients_reply. If every message',
  'has already been answered, do nothing. If you cannot help, or the customer',
  'asks for a person, call clients_handover with a short reason.',
  ...(facts.mode === 'draft' ? ['A person approves your reply before it is sent.'] : []),
].join('\n')

/** The facts a kickoff is rendered from, as they are now. */
export const loadClientsKickoffFacts = async (
  client: Pick<Prisma.TransactionClient, 'commsConversation' | 'commsEndpointAgentAccess'>,
  input: { conversationId: string; agentId: string },
): Promise<ClientsKickoffFacts | null> => {
  const conversation = await client.commsConversation.findUnique({
    where: { id: input.conversationId },
    select: { streams: { orderBy: { streamId: 'asc' }, take: 1, select: { stream: { select: {
      endpoint: { select: { id: true, label: true, provider: true } },
    } } } } },
  })
  const endpoint = conversation?.streams[0]?.stream.endpoint
  if (!endpoint) return null
  const access = await client.commsEndpointAgentAccess.findUnique({
    where: { endpointId_agentId: { endpointId: endpoint.id, agentId: input.agentId } },
    select: { mode: true },
  })
  return {
    conversationId: input.conversationId,
    endpointLabel: endpoint.label,
    provider: endpoint.provider,
    mode: access?.mode ?? null,
  }
}

/**
 * A Clients kickoff as its run starts: rendered again from the record and
 * written back, so the thread keeps what the run was told. Null for any
 * message that is not a kickoff of this thread's conversation.
 */
export const rerenderClientsReplyKickoff = async (
  prisma: PrismaClient,
  input: { messageId: string; metadata: Prisma.JsonValue | null; agentId: string; threadId: string },
): Promise<string | null> => {
  const conversationId = clientsKickoffConversationId(input.metadata)
  if (!conversationId) return null
  const owner = await prisma.commsConversation.findFirst({
    where: { id: conversationId, agentThreadId: input.threadId }, select: { id: true },
  })
  if (!owner) return null
  const facts = await loadClientsKickoffFacts(prisma, { conversationId, agentId: input.agentId })
  if (!facts) return null
  const content = renderClientsReplyKickoff(facts)
  await prisma.message.update({ where: { id: input.messageId }, data: { content } })
  return content
}
