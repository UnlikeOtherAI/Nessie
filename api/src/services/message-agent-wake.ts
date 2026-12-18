import type { Prisma } from '@prisma/client'
import { enqueueOrchestrateDecide, selectedTeamIdOf } from '@nessie/db'
import { parseChannelId, parseThreadId, type AgentMention } from '@nessie/schemas'
import { recordConversationOpener } from '@nessie/team-admin'
import type { CreateThreadMessageInput } from './message-create-contract.js'
import type { MessageWithReactions } from './message-read-model.js'
import type { ChannelAgent } from './message-agent-mentions.js'

export class ConversationOpenerUnavailable extends Error {}

/** A person's message and its agent wake commit together; replay needs neither again. */
export const enqueueMessageAgentWake = async (tx: Prisma.TransactionClient, context: {
  input: CreateThreadMessageInput
  message: Pick<MessageWithReactions, 'id' | 'role'>
  channelId: string
  channelAgents: ChannelAgent[]
  agentMentions: AgentMention[]
  selectedMentionUserIds?: string[] | undefined
  answeredCard?: boolean
}): Promise<void> => {
  const { input, message, channelId, channelAgents, agentMentions } = context
  if (input.openingAgentId) {
    const agentId = input.openingAgentId
    const bound = channelAgents.some(agent => agent.id === agentId
      && (!agent.principalUserId || agent.principalUserId === input.userId))
    if (!bound || !input.actorContext || !await recordConversationOpener(tx, {
      agentId, channelId, startedByUserId: input.userId, threadId: input.threadId,
      organizationId: input.actorContext.tenant.organizationId, teamId: selectedTeamIdOf(input.actorContext.tenant),
      messageId: message.id, clientMessageId: input.clientMessageId,
    })) throw new ConversationOpenerUnavailable()
  }
  // Ticket steering and the waiting card each own the delivery of their answer.
  if (input.ticketWorkSteer || context.answeredCard || channelAgents.length === 0) return
  if (!input.actorContext) throw new Error('Message agent wake requires its authorizer context')
  await enqueueOrchestrateDecide(tx, {
    actorContext: input.actorContext,
    ...(input.creditBudgetIntent ? { creditBudgetIntent: input.creditBudgetIntent } : {}),
    agentMentions,
    ...(context.selectedMentionUserIds?.length ? { selectedMentionUserIds: context.selectedMentionUserIds } : {}),
    channelAgents,
    channelId: parseChannelId(channelId),
    content: input.content,
    messageId: message.id,
    role: message.role,
    threadId: parseThreadId(input.threadId),
  }, `orchestrate:${message.id}`)
}
