import { z } from 'zod'
import { Prisma } from '@prisma/client'
import { publishMessageEnvelope } from '@nessie/runtime'
import { CHAT_MESSAGE_MAX_CHARS, redactDetectedSecrets } from '@nessie/schemas'
import { buildViewerThreadWhere, canReadCommunicationAgent, findTicketWorkThread } from '@nessie/team-admin'

import type { BuiltinToolRuntimeContext, ToolExecutionResult } from '../tool-types.js'
import { createAgentMessage } from '../execute/agent-message.js'
import { resolveActingMember } from './access.js'
import { resolveAddressableAgent } from './agent-conversation-directory.js'
import {
  CONVERSATION_DELIVERY_METADATA_KEY, nextConversationDeliveryHop, wakeConversationAgent,
} from './agent-conversation-delivery.js'
import { buildRealtimeScopesForChannel } from './message-destination.js'
import { requireConsumedSources, resolveToolPostBasis } from './tool-message-basis.js'
import { forwardTicketSteer, ticketSteerOutput } from './ticket-steer-forward.js'

const InputSchema = z.object({
  conversation: z.string().uuid(),
  message: z.string().trim().min(1).max(CHAT_MESSAGE_MAX_CHARS),
  agent: z.string().trim().min(1).optional(),
  requestReply: z.boolean().default(false),
})

/** An update is one attributed message; waking the recipient is an explicit choice. */
export const runAgentConversationSendTool = async (
  context: BuiltinToolRuntimeContext,
  input: Record<string, unknown>,
): Promise<ToolExecutionResult> => {
  requireConsumedSources(context)
  const args = InputSchema.parse(input)
  const runContext = context.runContext
  if (!runContext || !context.toolCallId) throw new Error('A conversation update requires an active tool call.')
  if (args.conversation === context.run.threadId) {
    throw new Error('This is the current conversation. Reply here normally instead.')
  }
  const member = await resolveActingMember(context)
  // A ticket's work thread takes only the person's own message, as their
  // steer, through the one writer that applies D2's rules.
  const workspace = await findTicketWorkThread(context.prisma, args.conversation)
  if (workspace) {
    const visible = await context.prisma.thread.count({ where: { id: args.conversation,
      ...buildViewerThreadWhere(member.userId, member.organizationId, member.teamId) } })
    // Naming an agent other than the one working the ticket names no steer at all.
    const otherAgent = args.agent !== undefined && await resolveAddressableAgent(context, member, args.agent)
      .then((agent) => agent.id !== workspace.agentId, () => true)
    const outcome = !visible
      ? { kind: 'refused' as const, reason: 'That conversation is unavailable for agent updates.', taskId: null }
      : otherAgent
        ? { kind: 'refused' as const, taskId: null,
          reason: 'That ticket\'s work thread belongs to another agent than the one you named.' }
        : await forwardTicketSteer(context, { workspaceThreadId: args.conversation })
    return {
      toolName: 'agent_conversation_send',
      inputSummary: `conversation=${args.conversation} ticketSteer=true`,
      outputPreview: ticketSteerOutput(outcome),
    }
  }
  const hop = await nextConversationDeliveryHop(context)
  const content = redactDetectedSecrets(args.message)
  const requestedAgent = args.agent
    ? await resolveAddressableAgent(context, member, args.agent) : null
  const clientMessageId = `conversation-update:${context.run.id}:${context.toolCallId}`

  const sent = await context.prisma.$transaction(async (tx) => {
    // The same tool call cannot post twice or wake the recipient twice on a retry.
    await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtextextended(${clientMessageId}, 0))`
    const thread = await tx.thread.findFirst({
      where: {
        id: args.conversation,
        ...buildViewerThreadWhere(member.userId, member.organizationId, member.teamId),
        channel: {
          AND: [buildViewerThreadWhere(member.userId, member.organizationId, member.teamId).channel ?? {},
            { archivedAt: null, deletedAt: null, adminOnlyPosting: false }],
        },
      },
      select: {
        id: true, agentId: true,
        channel: {
          select: {
            id: true, organizationId: true, projectId: true, teamId: true,
            systemChannelType: true, type: true,
            members: { select: { userId: true }, take: 2 },
            team: { select: { project: { select: { channelRoot: true } } } },
            agentBindings: {
              where: { OR: [{ principalUserId: null }, { principalUserId: member.userId }] },
              select: { agentId: true, agent: { select: { deletedAt: true } } },
            },
          },
        },
      },
    })
    if (!thread || await findTicketWorkThread(tx, thread.id)) {
      throw new Error('That conversation is unavailable for agent updates.')
    }
    const bindings = thread.channel.agentBindings.filter((binding) => !binding.agent.deletedAt)
    const targetAgentId = requestedAgent?.id ?? thread.agentId
      ?? (bindings.length === 1 ? bindings[0]?.agentId : null)
    if (!targetAgentId || (thread.agentId && thread.agentId !== targetAgentId)
      || !bindings.some((binding) => binding.agentId === targetAgentId)
      || !await canReadCommunicationAgent(context.prisma, member.actorContext, targetAgentId)) {
      throw new Error('Choose an agent who works in that conversation; use agent_conversations_list first.')
    }
    const existing = await tx.message.findFirst({
      where: { clientMessageId },
      select: { id: true, content: true, agentId: true, threadId: true, metadata: true },
    })
    if (existing) {
      const previous = z.object({
        agentConversationDelivery: z.object({ requestReply: z.boolean(), recipientAgentId: z.string() }),
      }).safeParse(existing.metadata)
      if (existing.content !== content || existing.agentId !== context.agentId || existing.threadId !== thread.id
        || !previous.success || previous.data.agentConversationDelivery.requestReply !== args.requestReply
        || previous.data.agentConversationDelivery.recipientAgentId !== targetAgentId) {
        throw new Error('This tool call already posted a different update.')
      }
      return { messageId: existing.id, targetAgentId, replayed: true }
    }
    const basis = await resolveToolPostBasis(context, thread.channel.id)
    const message = await createAgentMessage(tx, runContext, {
      agentId: context.agentId, clientMessageId, content, basis, role: 'assistant', threadId: thread.id,
      metadata: { [CONVERSATION_DELIVERY_METADATA_KEY]: {
        hop, sourceThreadId: context.run.threadId, sourceRunId: context.run.id,
        recipientAgentId: targetAgentId, requestReply: args.requestReply,
      } } as Prisma.InputJsonValue,
    })
    if (args.requestReply) await wakeConversationAgent(tx, context, {
      member, destination: thread.channel, agentId: targetAgentId,
      threadId: thread.id, messageId: message.id, message: content,
    })
    return { messageId: message.id, message, destination: thread.channel, targetAgentId, replayed: false }
  })
  if (sent.message && sent.destination) {
    await publishMessageEnvelope(context.realtimeTransport, buildRealtimeScopesForChannel({
      channelId: sent.destination.id, organizationId: member.organizationId,
      systemChannelType: sent.destination.systemChannelType,
    }), {
      channelId: sent.destination.id, threadId: args.conversation,
      message: { id: sent.message.id, content, role: 'assistant', agentId: context.agentId,
        restricted: sent.message.basis.length > 0 },
    }, { idempotencyKey: clientMessageId }).catch(() => {
      // Persistence succeeded. A failed live announcement must not invite a duplicate send.
      // The ordinary conversation read and its polling still return this committed message.
    })
  }
  return {
    toolName: 'agent_conversation_send',
    inputSummary: `conversation=${args.conversation} requestReply=${args.requestReply}`,
    outputPreview: JSON.stringify({ messageId: sent.messageId, threadId: args.conversation,
      agentId: sent.targetAgentId, status: args.requestReply ? 'reply_requested' : 'posted',
      replayed: sent.replayed }),
  }
}
