import type { Prisma } from '@prisma/client'
import { enqueueOrchestrateDecide, guestReachOf } from '@nessie/db'
import { parseChannelId, parseThreadId, type AgentMention } from '@nessie/schemas'
import type { CreateThreadMessageInput } from './message-create-contract.js'
import type { MessageWithReactions } from './message-read-model.js'
import type { ChannelAgent } from './message-agent-mentions.js'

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
  // Ticket steering and the waiting card each own the delivery of their answer.
  if (input.ticketWorkSteer || context.answeredCard || channelAgents.length === 0) return
  if (!input.actorContext) throw new Error('Message agent wake requires its authorizer context')
  // A project guest's post wakes no agent yet: a run's authority
  // (`createWorkerHumanAuthority`, `assertHumanRunScope`) admits members only,
  // so the wake would be refused and retried as if its author had to sign in
  // again. Agents answering guests is phase 5 of
  // docs/plans/2026-12-17-project-guests/technical-design.md.
  if (guestReachOf(input.actorContext.tenant)) return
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
