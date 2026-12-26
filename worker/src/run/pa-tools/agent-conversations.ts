import { Prisma } from '@prisma/client'
import {
  AgentConversationListFilterSchema, CONVERSATION_REF_SCHEMA_VERSION, ConversationRefMetadataSchema,
  type AgentConversationRecord,
} from '@nessie/schemas'
import { CONVERSATION_SOURCE_LABELS, listAgentConversationsForUser, loadConversationForUser } from '@nessie/team-admin'
import { z } from 'zod'
import { createAgentMessage } from '../execute/agent-message.js'
import { applyRunReplyBookkeeping } from '../execute/lifecycle.js'
import { publishMessageCreated } from '../execute/realtime.js'
import type { BuiltinToolRuntimeContext, ToolExecutionResult } from '../tool-types.js'
import { resolveActingMember, resolveEffectiveUserId, resolveRunTeamId } from './access.js'
import { formatSection } from './tool-output.js'
import {
  agentNotFound,
  describeRoom,
  describeStatus,
  recordStructuralConversationDirectoryRead,
  resolveAddressableAgent,
} from './agent-conversation-directory.js'
export { runAgentConversationStartTool, AgentConversationStartToolOutputSchema } from './agent-conversation-start.js'
export type { AgentConversationStartToolOutput } from './agent-conversation-start.js'

/**
 * The three conversation tools.
 *
 * A conversation is a `Thread` with `agent_id` set
 * (docs/plans/2026-09-08-agent-conversations.md). These tools are the
 * assistant's half of the doors the API routes open for a person:
 *
 * - `agent_conversation_start` — open one and give it a job. The `Thread` is
 *   written by the shared `startAgentConversation`, so the button and the tool
 *   place a conversation by the same rule; what is *this* door's is the
 *   authorship (the assistant speaks, not the person, so the opener is written
 *   through `createAgentMessage` with a computed disclosure basis) and the run
 *   it claims for the target.
 * - `agent_conversations_list` — the read that turns an agent's name into the
 *   thread ids the other two take, as `agent_list` turns one into the agent
 *   link whose last segment is the agentId.
 * - `conversation_reference` — put a live card for a conversation into this
 *   chat. Not PA-only: showing a conversation is a better-shaped message, and
 *   what a viewer then sees is decided per viewer by the card's own read.
 *
 * Nothing here decides visibility for itself. Agents resolve through the very
 * entitlement `agent_list` uses, rooms through `buildVisibleChannelWhere`, and
 * conversations through `listAgentConversationsForUser` /
 * `loadConversationForUser` as the acting person.
 */

const AgentConversationsListInputSchema = z.object({
  agent: z.string().trim().min(1).optional(),
  cursor: z.string().optional(),
  query: z.string().trim().optional(),
  bound: z.enum(['only', 'exclude']).optional(),
  work: z.enum(['ticket', 'document', 'event']).optional(),
  projectId: z.string().trim().uuid('projectId must be a project id.').optional(),
})

/**
 * What a row is about, from the record's own fields: the source that reports
 * into it (`source.kind`), or the ticket or document a work thread is for.
 * The project's id comes only when the reader may open it.
 */
const describeAbout = (record: AgentConversationRecord): string | null => {
  if (record.source) {
    const project = record.source.projectId ? ` projectId=${record.source.projectId}` : ''
    return `reports: ${CONVERSATION_SOURCE_LABELS[record.source.kind]}${project}`
  }
  if (record.ticket) return `ticket work taskId=${record.ticket.taskId}`
  if (record.document) return 'document review'
  return null
}

/**
 * A row titled by its bound project's name carries that name into the run:
 * the project joins what the run consumed, so a reply that repeats it reaches
 * only people who may open the project.
 */
export const recordProjectNameRead = (
  context: BuiltinToolRuntimeContext,
  record: Pick<AgentConversationRecord, 'titleFrom' | 'source'>,
): void => {
  const projectId = record.titleFrom === 'projectName' ? record.source?.projectId : undefined
  if (projectId) context.consumedSources?.add({ scopeType: 'project', scopeId: projectId })
}

/**
 * The title text stored in another room's message names no project: a row
 * titled by its project's name is called by its source's neutral label there.
 */
export const neutralTitle = (record: Pick<AgentConversationRecord, 'title' | 'titleFrom' | 'source'>): string =>
  record.titleFrom === 'projectName' && record.source ? CONVERSATION_SOURCE_LABELS[record.source.kind] : record.title

const ConversationReferenceInputSchema = z.object({
  // UUID-guarded here rather than in the handler: a malformed id reaching a
  // uuid column is a 500, and the model is perfectly capable of inventing one.
  conversation: z
    .string()
    .trim()
    .uuid('conversation must be a thread id — take it from agent_conversations_list.'),
  note: z.string().trim().min(1).max(500).optional(),
})

export const runAgentConversationsListTool = async (
  context: BuiltinToolRuntimeContext,
  input: Record<string, unknown>,
): Promise<ToolExecutionResult> => {
  const args = AgentConversationsListInputSchema.parse(input)
  const filter = AgentConversationListFilterSchema.parse({
    ...(args.bound ? { bound: args.bound } : {}),
    ...(args.work ? { work: args.work } : {}),
    ...(args.projectId ? { projectId: args.projectId } : {}),
  })
  const member = await resolveActingMember(context)
  const agent = args.agent ?? context.agentId
  const target = await resolveAddressableAgent(context, member, agent)

  // First page, as the acting person: `null` is "you can see nothing of this
  // agent", which is the same answer as "no such agent" on purpose.
  const page = await listAgentConversationsForUser(context.prisma, {
    sourceActor: context.actorContext,
    uoaIdentity: context.actorContext.actionContext.uoaIdentity,
    agentId: target.id,
    cursor: args.cursor,
    search: args.query,
    publicSearchOnly: Boolean(args.query?.trim()),
    filter,
    isOrganizationAdmin: member.isOrganizationAdmin,
    organizationId: member.organizationId,
    teamId: member.teamId,
    userId: member.userId,
  })
  if (!page) {
    throw agentNotFound(agent)
  }

  const privateChannels = await recordStructuralConversationDirectoryRead(
    context, page.data.map((record) => record.channel.id),
  )
  let omitted = false
  const lines = page.data.map((record) => {
    // A row of another private room keeps its redaction: neither its name nor
    // what it is about. The room this run is in is already this run's audience,
    // so its own rows read in full (its provenance is still recorded above).
    const isPrivate = privateChannels.has(record.channel.id) && record.channel.id !== context.channel.id
    if (isPrivate) omitted = true
    const name = isPrivate ? 'Private conversation' : `${record.title} · ${describeRoom(record.channel)}`
    const about = isPrivate ? null : describeAbout(record)
    if (!isPrivate) recordProjectNameRead(context, record)
    return `- ${name} · ${describeStatus(record)}${about ? ` · ${about}` : ''}`
      + ` · threadId=${record.id} channelId=${record.channel.id}`
  })
  const privateHint = omitted
    ? 'Private titles are omitted. Read a conversation to inspect its contents.' : null
  const searchHint = args.query?.trim() ? 'Search covers public conversations only.' : null
  return {
    inputSummary: `agent="${agent}"`,
    outputPreview:
      lines.length > 0
        ? [formatSection(`Conversations with ${target.name} (${lines.length})`, lines),
        `nextCursor=${page.meta.nextCursor ?? 'none'}`,
        ...[privateHint, searchHint].filter((value): value is string => value !== null)].join('\n')
      : searchHint
        ? ['No matching public conversations.', searchHint].join('\n')
        : `You cannot see any conversation with "${target.name}" yet.`,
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
    /** What this run is told the conversation is called. */
    title: string
    /** What the posted message says it is called: never a project's name. */
    storedTitle: string
  }
  if (actingUserId) {
    // The acting person's own visibility, through the one predicate every
    // conversation read shares (`buildViewerThreadWhere`, inside this).
    const record = await loadConversationForUser(context.prisma, {
      sourceActor: context.actorContext,
      uoaIdentity: context.actorContext.actionContext.uoaIdentity,
      organizationId,
      teamId: resolveRunTeamId(context),
      threadId: args.conversation,
      userId: actingUserId,
    })
    if (!record) {
      throw new Error(
        'I can\'t find that conversation. Use agent_conversations_list to see the ones '
        + 'you can reach and take the thread id from there.',
      )
    }
    const privateChannels = await recordStructuralConversationDirectoryRead(context, [record.channel.id])
    const isOtherPrivateRoom = privateChannels.has(record.channel.id) && record.channel.id !== context.channel.id
    let requesterIsSoleReader = false
    if (isOtherPrivateRoom) {
      const destMembers = await context.prisma.channelMember.findMany({
        where: { channelId: context.channel.id },
        select: { userId: true },
        take: 2,
      })
      requesterIsSoleReader = destMembers.length === 1 && destMembers[0]?.userId === actingUserId
    }
    const maskTitle = isOtherPrivateRoom && !requesterIsSoleReader
    if (!maskTitle) recordProjectNameRead(context, record)
    reference = {
      agentId: record.agentId,
      channelId: record.channel.id,
      threadId: record.id,
      title: maskTitle ? 'Private conversation' : record.title,
      storedTitle: maskTitle ? 'Private conversation' : neutralTitle(record),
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
      storedTitle: thread.title?.trim() || thread.channel.label,
    }
  }

  await postConversationCard(context, runContext, {
    agentId: reference.agentId,
    channelId: reference.channelId,
    content: args.note ?? `Here is the conversation: "${reference.storedTitle}".`,
    threadId: reference.threadId,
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

/**
 * Post the live card for a conversation into the run's own chat, as the run's
 * reply (under its reply root when it has one), and announce it. `id` is
 * given by a caller whose request names it, so the card is posted once.
 */
export const postConversationCard = async (
  context: BuiltinToolRuntimeContext,
  runContext: NonNullable<BuiltinToolRuntimeContext['runContext']>,
  card: { agentId: string; channelId: string; threadId: string; content: string; id?: string },
): Promise<void> => {
  const message = await createAgentMessage(context.prisma, runContext, {
    ...(card.id ? { id: card.id } : {}),
    agentId: context.agentId,
    content: card.content,
    metadata: {
      conversationRef: ConversationRefMetadataSchema.parse({
        agentId: card.agentId,
        channelId: card.channelId,
        schemaVersion: CONVERSATION_REF_SCHEMA_VERSION,
        threadId: card.threadId,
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
}
