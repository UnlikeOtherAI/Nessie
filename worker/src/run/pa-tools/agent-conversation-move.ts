import { AGENT_CONVERSATION_MOVE_TOOL_ID } from '@nessie/runtime'
import { CONVERSATION_SOURCE_LABELS } from '@nessie/team-admin'
import {
  announceConversationMove, keyedUuid, loadAgentDirectRoom, requestConversationMove,
  type ConversationMoveRequestOutcome, type ConversationMoveRequestRefusal, type MovedSource,
} from '@nessie/team-admin/agent-source-conversation'
import { z } from 'zod'

import type { BuiltinToolRuntimeContext, ToolExecutionResult } from '../tool-types.js'
import { resolveLiveActingMember, resolveRunTeamId } from './access.js'
import { postConversationCard } from './agent-conversations.js'
import { personsOwnChatTurn } from './own-chat-turn.js'

/**
 * `agent_conversation_move` — "move this to another conversation"
 * (docs/plans/2026-12-17-agent-conversation-organisation.md → D3, Doors). The
 * same request `POST /api/v1/agents/threads/:threadId/move-updates` makes
 * (`requestConversationMove`), on the DM person's own live turn only
 * (`personsOwnChatTurn`, the rule the ticket steer reads too): not a
 * continuation or Restart somebody else pressed, not a trigger, delegation or
 * handoff, not a confined run. A connected app's message counts as the
 * person's, and the move's audit row names its credential. Whether the person
 * asked for a move is the model's judgement; this handler only checks who is
 * asking and where.
 */

const UUID = z.string().trim().uuid()
/** The tool's input, exported for the evaluation's grader to read calls by. */
export const AgentConversationMoveInputSchema = z.object({
  conversation: UUID.optional(),
  to: z.union([z.literal('new'), z.string().trim().uuid('Use "new" or the destination conversation UUID.')]),
  title: z.string().trim().min(1).max(200).optional(),
  sources: z.array(UUID).min(1, 'For all updates omit sources. For one schedule supply its UUID.').max(50).optional(),
}).strict()

const NOT_LIVE = 'Only the person this chat is with can move its updates, and only while they are asking you here.'
const BOTH_FROMS = 'Name either the conversation to move everything from (conversation) or the updates to move '
  + '(sources), not both.'

/** Same words for a missing id and one of another chat, person or team. */
export const MOVE_REFUSALS: Record<ConversationMoveRequestRefusal, string> = {
  request_key_reused: 'This message already moved other updates with other arguments; nothing more moved.',
  not_found: 'I can\'t find that conversation or update in this chat. Take ids from agent_conversations_list, '
    + 'list_scheduled_tasks or this chat.',
  destination_not_found: 'I can\'t find that destination among this chat\'s conversations. Use `new` or an id '
    + 'from agent_conversations_list.',
  nothing_to_move: 'Nothing reports into that conversation, so nothing moved.',
  skip_when_empty: 'Nothing moved. This schedule can only post when its original conversation has new activity.',
  same_conversation: 'Those updates already report into that conversation; nothing moved.',
  general: 'Updates cannot move to General. Choose `new` or another conversation.',
  workspace: 'That conversation is a ticket, document or event workspace. Choose `new` or another conversation.',
  sms: 'That is a text-message thread. Choose `new` or another conversation.',
  booking: 'That is a booking thread. Choose `new` or another conversation.',
  email: 'That is an email thread. Choose `new` or another conversation.',
  wireframe: 'That conversation belongs to a wireframe. Choose `new` or another conversation.',
  dashboard: 'That conversation belongs to a dashboard. Choose `new` or another conversation.',
  clients: 'That conversation belongs to Clients. Choose `new` or another conversation.',
  other_agent: 'That conversation is with another agent. Choose `new` or another conversation.',
}

/**
 * What the tool asks to move, and the key of that request: one move per
 * message and arguments, so a restarted call finds the first one's receipt.
 * The same updates named in another order, or twice, are the same request.
 */
export const moveRequestOf = (
  messageId: string,
  threadId: string,
  args: { conversation?: string; to: string; title?: string; sources?: string[] },
) => {
  const from = args.sources ? { sourceIds: [...new Set(args.sources)].sort() }
    : { threadId: args.conversation ?? threadId }
  const to = args.to === 'new' ? 'new' as const : { threadId: args.to }
  return { from, to, requestKey: `tool:${messageId}:${JSON.stringify([from, to, args.title ?? null])}` }
}

/** The unique-id conflict of a card a concurrent call of the same message already wrote. */
const isDuplicateCard = (error: unknown): boolean =>
  error instanceof Error && 'code' in error && (error as { code?: unknown }).code === 'P2002'

/**
 * A source by its name when the person may read it, else by its kind alone. A
 * project's name is the project's content: it joins what the run read before
 * it goes into the output, so a reply that repeats it reaches only people who
 * may open the project.
 */
const sourceLine = (
  context: BuiltinToolRuntimeContext,
  source: Pick<MovedSource, 'id' | 'kind' | 'name' | 'projectId'>,
): string => {
  if (source.name) {
    // The loader names a project only with its id, when the person may open it.
    if (source.kind === 'project' && source.projectId) {
      context.consumedSources?.add({ scopeType: 'project', scopeId: source.projectId })
    }
    return `"${source.name}" (id ${source.id})`
  }
  return source.kind === 'manual' ? 'a manual trigger' : `"${CONVERSATION_SOURCE_LABELS[source.kind]}"`
}

const describeMoved = (
  context: BuiltinToolRuntimeContext,
  outcome: Extract<ConversationMoveRequestOutcome, { kind: 'moved' }>,
): string => [
  outcome.repeated
    ? `This move was already made, to threadId=${outcome.threadId}; it moved:`
    : `Moved to ${outcome.created ? 'a new conversation' : 'that conversation'} (threadId=${outcome.threadId}):`,
  ...outcome.moved.map((source) => `- ${sourceLine(context, source)}`),
  ...outcome.keptBehind.map((source) => `- stayed: ${sourceLine(context, source)}, ${source.reason === 'skip_when_empty'
    ? 'because it posts only when its own conversation has something new' : 'because it already reports there'}`),
  'Work already started finishes in the conversation it started in; the next update arrives in the new one. '
    + 'The old conversation keeps its history. A live card for the destination is posted here.',
].join('\n')

export const parseConversationMove = (input: Record<string, unknown>) => {
  const args = AgentConversationMoveInputSchema.parse(input)
  if (args.sources && args.conversation) throw new Error(BOTH_FROMS)
  return args
}

export const runAgentConversationMoveTool = async (
  context: BuiltinToolRuntimeContext,
  input: Record<string, unknown>,
): Promise<ToolExecutionResult> => {
  const args = parseConversationMove(input)
  const runContext = context.runContext
  const personId = context.actorContext.actor.actorId
  if (!runContext) throw new Error(NOT_LIVE)
  const turn = await personsOwnChatTurn(context, personId)
  if (turn.kind !== 'own') throw new Error(NOT_LIVE)
  // The run's own room must be this agent's DM with the person asking.
  const room = await loadAgentDirectRoom(context.prisma, context.channel.id)
  if (!room || room.agentId !== context.agentId || room.personUserId !== personId
    || room.organizationId !== context.channel.organizationId || room.teamId !== resolveRunTeamId(context)) {
    throw new Error(NOT_LIVE)
  }
  const member = await resolveLiveActingMember(context)
  if (member.userId !== personId || member.teamId !== room.teamId) throw new Error(NOT_LIVE)

  const { from, to, requestKey } = moveRequestOf(context.run.messageId, context.run.threadId, args)
  const outcome = await requestConversationMove(context.prisma, {
    actor: { organizationId: member.organizationId, teamId: member.teamId, userId: member.userId,
      isOrganizationAdmin: member.isOrganizationAdmin, uoaMembershipVerified: member.uoaMembershipVerified === true },
    from, to, title: args.title, requestKey,
    room: { channelId: room.channelId, agentId: room.agentId },
    audit: { actorType: 'user', actorId: personId, requestId: context.actorContext.actionContext.requestId,
      agentCredentialId: turn.agentCredentialId, via: 'agent_tool' },
  })
  if (outcome.kind === 'refused') throw new Error(MOVE_REFUSALS[outcome.reason])

  // A repeat announces too: it carries nothing, and catches up a screen a crash after commit left stale.
  await announceConversationMove(context.realtimeTransport, outcome).catch((error: unknown) => {
    console.warn('[worker] a conversation move was not announced', error)
  })
  const cardId = keyedUuid(`nessie:conversation-move-card:${context.run.messageId}:${outcome.threadId}`)
  if (!await context.prisma.message.findUnique({ where: { id: cardId }, select: { id: true } })) {
    // A concurrent call of the same message may write it first; its id is fixed, so that one stands.
    await postConversationCard(context, runContext, {
      id: cardId, agentId: outcome.agentId, channelId: outcome.channelId, threadId: outcome.threadId,
      content: 'Updates now report into this conversation.',
    }).catch((error: unknown) => {
      if (!isDuplicateCard(error)) throw error
    })
  }
  return {
    inputSummary: `to=${args.to}`,
    outputPreview: describeMoved(context, outcome),
    toolName: AGENT_CONVERSATION_MOVE_TOOL_ID,
  }
}
