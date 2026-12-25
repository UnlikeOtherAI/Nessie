import type { Prisma } from '@prisma/client'
import {
  admitConversationMessage, claimThreadRunOrPend, enqueueOrchestrateDecide, lockThreadRunSlot,
  purposeDrainsAlone, selectedTeamIdOf,
} from '@nessie/db'
import { isOneOnOneAgentRoom } from '@nessie/runtime'
import {
  ONE_ON_ONE_DECISION_FINGERPRINT, PERSON_MESSAGE_AUTHORSHIP, parseChannelId, parseThreadId,
  withDelegatedSystemDmIdentity, type AgentMention,
} from '@nessie/schemas'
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
  channel: { type: string; systemChannelType: string | null; members: readonly unknown[] }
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

  // A chat steer must be visible to the next boundary as soon as the message
  // commits, even if the decision queue is busy. Retain the normal ingress
  // record above: it is the proof required to admit this exact human send.
  const agent = channelAgents[0]
  const { channel } = context
  if (!agent || agent.principalUserId || input.authorship !== PERSON_MESSAGE_AUTHORSHIP
    || input.creditBudgetIntent || input.openingAgentId || input.admitTicketReference
    || input.explicitGoalIntent || input.clientsEmailRequest || input.mailSurfaceDoorway
    || input.actorContext.actor.actorType !== 'user' || input.actorContext.actor.actorId !== input.userId
    || purposeDrainsAlone(input.actorContext.actionContext.purpose)
    || !isOneOnOneAgentRoom({ ...channel, memberCount: channel.members.length }, channelAgents)) return

  const slot = { agentId: agent.id, threadId: input.threadId }
  await lockThreadRunSlot(tx, slot)
  const active = await tx.$queryRaw<{ id: string }[]>`
    SELECT id FROM runs WHERE thread_id = ${input.threadId}::uuid AND agent_id = ${agent.id}::uuid
      AND principal_user_id IS NULL AND status = 'running'
      AND steering_requester_user_id = ${input.userId}::uuid
      AND reply_root_message_id IS NOT DISTINCT FROM ${input.rootMessageId ?? null}::uuid
    FOR SHARE`
  if (!active.length) return

  const actorContext = withDelegatedSystemDmIdentity(input.actorContext, channel)
  const { triggerId, triggerDeliveryId } = await admitConversationMessage(tx, actorContext, {
    ...slot, channelId, messageId: message.id,
  })
  const replyPlacement = input.rootMessageId ? 'thread' : 'channel'
  const outcome = await claimThreadRunOrPend(tx, { ...slot, pending: {
    actorContext, channelId, interactive: true, messageId: message.id, replyPlacement, triggerId, triggerDeliveryId,
  } })
  if (outcome !== 'pended') throw new Error('Working run lost its steering message')
  // The ordinary decide job replays this receipt, without asking a model
  // whether to react, open a different exchange or press a card.
  await tx.message.update({ where: { id: message.id }, data: { channelDecision: {
    policyFingerprint: ONE_ON_ONE_DECISION_FINGERPRINT, authorizer: null, basisScopes: [], disclosureSources: [],
    decisions: [{ action: 'reply', agentId: agent.id, replyPlacement }],
  } } })
}
