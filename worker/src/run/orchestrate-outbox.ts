import type { PrismaClient } from '@prisma/client'
import type { OrchestratorDecision } from '@nessie/runtime'

import type { ChannelAgent } from './orchestrate-candidates.js'

/**
 * A note a person sent back from the Outbox answers the agent that prepared
 * those messages, so it wakes that agent structurally, as a card press does
 * (docs/standards/clients-outbox.md → "Sending back"). The API writes the note
 * as the person's reply under the request's card and records it on the items
 * it sent back in the same transaction (`OutboxItem.sentBackMessageId`, a
 * column no client can write), which is the fact read here — never the note's
 * words. No judgement is asked: one free to answer "stay out" would leave the
 * messages waiting with the agent for a rewrite it never hears about.
 */
export const resolveOutboxSendBackDecisions = async (
  prisma: Pick<PrismaClient, 'outboxItem'>,
  input: { channelAgents: ChannelAgent[]; messageId: string; role: string; rootMessageId: string | null },
): Promise<OrchestratorDecision[] | null> => {
  if (input.role !== 'user') return null
  const item = await prisma.outboxItem.findFirst({ where: { sentBackMessageId: input.messageId },
    select: { request: { select: { agentId: true } } } })
  const agent = item ? input.channelAgents.find((candidate) => candidate.id === item.request?.agentId) : undefined
  if (!agent) return null
  return [{
    action: 'reply',
    agentId: agent.id,
    ...(agent.principalUserId ? { principalUserId: agent.principalUserId } : {}),
    replyPlacement: input.rootMessageId === null ? 'channel' : 'thread',
  }]
}
