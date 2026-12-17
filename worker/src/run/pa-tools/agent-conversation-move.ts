import { AGENT_CONVERSATION_MOVE_TOOL_ID } from '@nessie/runtime'
import { CONVERSATION_SOURCE_LABELS } from '@nessie/team-admin'
import {
  announceConversationMove, keyedUuid, loadAgentDirectRoom, requestConversationMove,
  type ConversationMoveRequestOutcome, type MovedSource, type MoveRefusalReason,
} from '@nessie/team-admin/agent-source-conversation'
import { z } from 'zod'

import { emitWorkerAuditEvent } from '../execute/policy.js'
import { isPersonsOwnTurn, loadTurnMessages } from '../project-operator-admission.js'
import type { BuiltinToolRuntimeContext, ToolExecutionResult } from '../tool-types.js'
import { resolveLiveActingMember, resolveRunTeamId } from './access.js'
import { postConversationCard } from './agent-conversations.js'

/**
 * `agent_conversation_move` — "move this to another conversation"
 * (docs/plans/2026-12-17-agent-conversation-organisation.md → D3, Doors). The
 * same request `POST /api/v1/agents/threads/:threadId/move-updates` makes
 * (`requestConversationMove`), on the DM person's own live turn only: not a
 * continuation somebody else resumed, not a trigger, delegation or handoff,
 * not a confined run. Whether the person asked for a move is the model's
 * judgement; this handler only checks who is asking and where.
 */

const UUID = z.string().trim().uuid()
const InputSchema = z.object({
  conversation: UUID.optional(),
  to: z.union([z.literal('new'), UUID]),
  title: z.string().trim().min(1).max(200).optional(),
  sources: z.array(UUID).min(1).max(50).optional(),
}).strict()

const NOT_LIVE = 'Only the person this chat is with can move its updates, and only while they are asking you here.'

/** Same words for a missing id and one of another chat, person or team. */
const REFUSALS: Record<MoveRefusalReason, string> = {
  not_found: 'I can\'t find that conversation or update in this chat. Take ids from agent_conversations_list, '
    + 'list_scheduled_tasks or this chat.',
  destination_not_found: 'I can\'t find that destination among this chat\'s conversations. Use `new` or an id '
    + 'from agent_conversations_list.',
  nothing_to_move: 'Nothing reports into that conversation, so nothing moved.',
  skip_when_empty: 'That schedule posts only when its own conversation has something new, so it stays where it is.',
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

/** Whether this run is the DM person's own live turn, read from the run's own rows. */
const isOwnLiveTurn = async (context: BuiltinToolRuntimeContext): Promise<boolean> => {
  const { actor, actionContext } = context.actorContext
  const runContext = context.runContext
  if (!runContext || context.run.interactive !== true || actor.actorType !== 'user') return false
  if (actionContext.purpose || (actionContext.effectiveUserId && actionContext.effectiveUserId !== actor.actorId)) {
    return false
  }
  if (runContext.run.delegationInvocationId || runContext.emailTriggerReply || runContext.sentryTriageScope) {
    return false
  }
  const ids = [...new Set([context.run.messageId, ...(context.run.batchMessageIds ?? [])])]
  const [run, messages] = await Promise.all([
    context.prisma.run.findUnique({ where: { id: context.run.id },
      select: { continuationOfRunId: true, restartOfRunId: true, triggerMessageId: true } }),
    loadTurnMessages(context.prisma, ids),
  ])
  return isPersonsOwnTurn({
    actorId: actor.actorId, batchMessageIds: context.run.batchMessageIds ?? null, messageId: context.run.messageId,
    messages, resumedByUserId: context.run.resumedByUserId ?? null, run, threadId: context.run.threadId,
  })
}

/** A source by its name when the person may read it, else by its kind alone. */
const sourceLine = (source: Pick<MovedSource, 'id' | 'kind' | 'name'>): string => {
  if (source.name) return `"${source.name}" (id ${source.id})`
  return source.kind === 'manual' ? 'a manual trigger' : `"${CONVERSATION_SOURCE_LABELS[source.kind]}"`
}

const describeMoved = (outcome: Extract<ConversationMoveRequestOutcome, { kind: 'moved' }>): string => [
  outcome.repeated
    ? `This move was already made; these report into threadId=${outcome.threadId} now:`
    : `Moved to ${outcome.created ? 'a new conversation' : 'that conversation'} (threadId=${outcome.threadId}):`,
  ...outcome.moved.map((source) => `- ${sourceLine(source)}`),
  ...outcome.keptBehind.map((source) => `- stayed: ${sourceLine(source)}, ${source.reason === 'skip_when_empty'
    ? 'because it posts only when its own conversation has something new' : 'because it already reports there'}`),
  'Work already started finishes in the conversation it started in; the next update arrives in the new one. '
    + 'The old conversation keeps its history. A live card for the destination is posted here.',
].join('\n')

export const runAgentConversationMoveTool = async (
  context: BuiltinToolRuntimeContext,
  input: Record<string, unknown>,
): Promise<ToolExecutionResult> => {
  const args = InputSchema.parse(input)
  const runContext = context.runContext
  if (!runContext || !await isOwnLiveTurn(context)) throw new Error(NOT_LIVE)
  // The run's own room must be this agent's DM with the person asking.
  const room = await loadAgentDirectRoom(context.prisma, context.channel.id)
  const personId = context.actorContext.actor.actorId
  if (!room || room.agentId !== context.agentId || room.personUserId !== personId
    || room.organizationId !== context.channel.organizationId || room.teamId !== resolveRunTeamId(context)) {
    throw new Error(NOT_LIVE)
  }
  const member = await resolveLiveActingMember(context)
  if (member.userId !== personId || member.teamId !== room.teamId) throw new Error(NOT_LIVE)

  const from = args.sources ? { sourceIds: args.sources } : { threadId: args.conversation ?? context.run.threadId }
  const to = args.to === 'new' ? 'new' as const : { threadId: args.to }
  const outcome = await requestConversationMove(context.prisma, {
    actor: { organizationId: member.organizationId, teamId: member.teamId, userId: member.userId,
      isOrganizationAdmin: member.isOrganizationAdmin, uoaMembershipVerified: member.uoaMembershipVerified === true },
    from, to, title: args.title,
    // One move per message and arguments: a restarted call finds the first one's work.
    requestKey: `${context.run.messageId}:${JSON.stringify([from, to, args.title ?? null])}`,
    room: { channelId: room.channelId, agentId: room.agentId },
  })
  if (outcome.kind === 'refused') throw new Error(REFUSALS[outcome.reason])

  if (!outcome.repeated) {
    await emitWorkerAuditEvent(context.prisma, member.actorContext, {
      action: 'conversation.updates_moved', outcome: 'success', resourceType: 'thread', resourceId: outcome.threadId,
      metadata: { agentId: outcome.agentId, created: outcome.created,
        sourceIds: outcome.moved.map((source) => source.id),
        fromThreadIds: [...new Set(outcome.moved.map((source) => source.fromThreadId))], via: 'agent_tool' },
      tenantOverride: { organizationId: member.organizationId, teamId: member.teamId, channelId: outcome.channelId },
    })
    await announceConversationMove(context.realtimeTransport, outcome).catch((error: unknown) => {
      console.warn('[worker] a conversation move was not announced', error)
    })
  }
  const cardId = keyedUuid(`nessie:conversation-move-card:${context.run.messageId}:${outcome.threadId}`)
  if (!await context.prisma.message.findUnique({ where: { id: cardId }, select: { id: true } })) {
    await postConversationCard(context, runContext, {
      id: cardId, agentId: outcome.agentId, channelId: outcome.channelId, threadId: outcome.threadId,
      content: 'Updates now report into this conversation.',
    })
  }
  return {
    inputSummary: `to=${args.to}`,
    outputPreview: describeMoved(outcome),
    toolName: AGENT_CONVERSATION_MOVE_TOOL_ID,
  }
}
