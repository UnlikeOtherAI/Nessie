import { Prisma } from '@prisma/client'
import { CONVERSATION_REF_SCHEMA_VERSION, ConversationRefMetadataSchema,
  type AgentConversationRecord } from '@nessie/schemas'
import { listAgentConversationsForUser, loadConversationForUser } from '@nessie/team-admin'
import { z } from 'zod'

import { createAgentMessage } from '../execute/agent-message.js'
import { applyRunReplyBookkeeping } from '../execute/lifecycle.js'
import { publishMessageCreated } from '../execute/realtime.js'
import type { BuiltinToolRuntimeContext, ToolExecutionResult } from '../tool-types.js'
import { resolveActingMember, resolveEffectiveUserId } from './access.js'
import { agentNotFound, describeRoom, resolveAddressableAgent } from './agent-conversation-addressing.js'
import { formatSection } from './tool-output.js'

export { runAgentConversationStartTool, AgentConversationStartToolOutputSchema,
  type AgentConversationStartToolOutput } from './agent-conversation-start.js'

// Conversation reads and live cards share the UI's acting-person entitlement.
// Creation owns its short pinned write transaction in agent-conversation-start.

const AgentConversationsListInputSchema = z.object({
  agent: z.string().trim().min(1, 'agent is required — a name or an agentId.'),
})

const ConversationReferenceInputSchema = z.object({
  // UUID-guarded here rather than in the handler: a malformed id reaching a
  // uuid column is a 500, and the model is perfectly capable of inventing one.
  conversation: z
    .string()
    .trim()
    .uuid('conversation must be a thread id — take it from agent_conversations_list.'),
  note: z.string().trim().min(1).max(500).optional(),
})

/**
 * What a conversation is doing, in one word, from the record's own fields.
 *
 * Structural: an active run's status, else how the last one ended. Never
 * composed from message content, and never a status the record did not state.
 */
const describeStatus = (record: AgentConversationRecord): string => {
  if (record.activeRun) {
    switch (record.activeRun.status) {
      case 'running':
        return 'running'
      case 'pending':
        return 'queued'
      default:
        return 'waiting'
    }
  }
  switch (record.lastRunOutcome) {
    case 'completed':
      return 'done'
    case 'failed':
      return 'failed'
    default:
      return 'idle'
  }
}

export const runAgentConversationsListTool = async (
  context: BuiltinToolRuntimeContext,
  input: Record<string, unknown>,
): Promise<ToolExecutionResult> => {
  const args = AgentConversationsListInputSchema.parse(input)
  const member = await resolveActingMember(context)
  const target = await resolveAddressableAgent(context, member, args.agent)

  // First page, as the acting person: `null` is "you can see nothing of this
  // agent", which is the same answer as "no such agent" on purpose.
  const page = await listAgentConversationsForUser(context.prisma, {
    uoaIdentity: context.actorContext.actionContext.uoaIdentity,
    agentId: target.id,
    organizationId: member.organizationId,
    userId: member.userId,
  })
  if (!page) {
    throw agentNotFound(args.agent)
  }

  const lines = page.data.map((record) =>
    `- ${record.title} · ${describeRoom(record.channel)} · ${describeStatus(record)}`
    + ` · thread=${record.id}`,
  )
  return {
    inputSummary: `agent="${args.agent}"`,
    outputPreview:
      formatSection(`Conversations with ${target.name} (${lines.length})`, lines)
      || `You cannot see any conversation with "${target.name}" yet.`,
    toolName: 'agent_conversations_list',
  }
}

export const runConversationReferenceTool = async (
  context: BuiltinToolRuntimeContext,
  input: Record<string, unknown>,
): Promise<ToolExecutionResult> => {
  const args = ConversationReferenceInputSchema.parse(input)
  const runContext = context.runContext
  if (!runContext) {
    throw new Error('Unable to resolve the current conversation.')
  }
  const organizationId = String(context.channel.organizationId)
  const actingUserId = resolveEffectiveUserId(context)

  let reference: {
    agentId: string
    channelId: string
    threadId: string
    title: string
  }
  if (actingUserId) {
    // The acting person's own visibility, through the one predicate every
    // conversation read shares (`buildViewerThreadWhere`, inside this).
    const record = await loadConversationForUser(context.prisma, {
    uoaIdentity: context.actorContext.actionContext.uoaIdentity,
      organizationId,
      threadId: args.conversation,
      userId: actingUserId,
    })
    if (!record) {
      throw new Error(
        'I can\'t find that conversation. Use agent_conversations_list to see the ones '
        + 'you can reach and take the thread id from there.',
      )
    }
    reference = {
      agentId: record.agentId,
      channelId: record.channel.id,
      threadId: record.id,
      title: record.title,
    }
  } else {
    // No person asking, so there is no visibility to borrow. The run is bounded
    // to its own channel, the way `assertReachableImages` bounds a card image.
    const thread = await context.prisma.thread.findFirst({
      where: { channelId: context.channel.id, id: args.conversation },
      select: {
        id: true,
        agentId: true,
        title: true,
        channel: {
          select: {
            id: true,
            label: true,
            agentBindings: {
              orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
              select: { agentId: true },
              take: 1,
            },
          },
        },
      },
    })
    if (!thread) {
      throw new Error(
        'Nobody is asking on this run, so I can only show a conversation from this very '
        + 'channel, and that thread is not one.',
      )
    }
    const agentId = thread.agentId ?? thread.channel.agentBindings[0]?.agentId
    if (!agentId) {
      throw new Error('That thread is not a conversation with an agent.')
    }
    reference = {
      agentId,
      channelId: thread.channel.id,
      threadId: thread.id,
      title: thread.title?.trim() || thread.channel.label,
    }
  }

  const content = args.note ?? `Here is the conversation: "${reference.title}".`
  const message = await createAgentMessage(context.prisma, runContext, {
    agentId: context.agentId,
    content,
    metadata: {
      conversationRef: ConversationRefMetadataSchema.parse({
        agentId: reference.agentId,
        channelId: reference.channelId,
        schemaVersion: CONVERSATION_REF_SCHEMA_VERSION,
        threadId: reference.threadId,
      }),
    } as Prisma.InputJsonValue,
    role: 'assistant',
    threadId: runContext.run.threadId,
    ...(runContext.replyRootMessageId
      ? { rootMessageId: runContext.replyRootMessageId }
      : {}),
  })

  const reply = runContext.replyRootMessageId
    ? await applyRunReplyBookkeeping(context.prisma, runContext, message.createdAt)
    : undefined
  await publishMessageCreated(context.realtimeTransport, runContext, {
    content: message.content,
    messageId: message.id,
    role: 'assistant',
    ...(message.basis.length > 0 ? { restricted: true } : {}),
    ...(reply ? { reply } : {}),
  })

  return {
    inputSummary: `conversation=${args.conversation}`,
    outputPreview: [
      `Posted a live card for "${reference.title}" (thread=${reference.threadId}).`,
      'It reads its own status every time somebody looks, so do not restate it.',
    ].join('\n'),
    toolName: 'conversation_reference',
  }
}
