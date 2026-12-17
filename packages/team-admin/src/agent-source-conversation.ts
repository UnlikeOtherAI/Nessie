import type { Prisma } from '@prisma/client'
import { projectInTeamWhere } from '@nessie/db'

import { loadAgentDirectRoom, openRoomConversation, type AgentDirectRoom } from './agent-direct-room.js'
import { AgentSourceConversationError, assertTransactionClient } from './agent-source-transaction.js'

/**
 * Where a standing source reports in an agent DM, decided in one place
 * (docs/plans/2026-12-17-agent-conversation-organisation.md → D4). Creation
 * paths call these; none picks a thread itself.
 *
 * - A trigger's conversation is its `report_thread_id` (`openTriggerConversation`).
 * - Every other source is a row in `agent_conversation_bindings`
 *   (`ensureBoundConversation`).
 * - The person moves either with `moveConversationUpdates`.
 */
export { loadAgentDirectRoom, resolveAgentDirectRoom, type AgentDirectRoom } from './agent-direct-room.js'
export {
  isOccurrenceThread, isStandingTrigger, occurrenceThreadSql, triggerReportThreadId, triggerSkipsWhenEmpty,
  type StandingTriggerCandidate,
} from './agent-trigger-route.js'
export { listConversationSources, type ConversationSource, type ConversationSourceViewer }
  from './agent-conversation-sources.js'
export { AgentSourceConversationError, assertTransactionClient } from './agent-source-transaction.js'
export {
  moveConversationUpdates, type MoveConversationActor, type MoveConversationUpdatesOutcome, type MoveRefusalReason,
} from './agent-conversation-move.js'

type Tx = Prisma.TransactionClient

const requireDirectRoom = async (
  tx: Tx,
  input: { agentId: string; channelId: string; personUserId: string },
): Promise<AgentDirectRoom> => {
  const room = await loadAgentDirectRoom(tx, input.channelId)
  if (!room || room.agentId !== input.agentId) {
    throw new AgentSourceConversationError('not_agent_direct_room', 'Not this agent\'s DM with one person.')
  }
  if (room.personUserId !== input.personUserId) {
    throw new AgentSourceConversationError('not_room_person', 'Not the person this DM is with.')
  }
  return room
}

/**
 * A standing trigger's own conversation in an agent DM, opened in the
 * transaction that creates the trigger, whose id the caller stores as
 * `report_thread_id`. Titled with the trigger's name when the DM's own person
 * set it up (the caller passes `name` only then); untitled otherwise, and the
 * list supplies a neutral label for its kind. Instructions are never a title.
 */
export const openTriggerConversation = async (
  tx: Tx,
  input: { agentId: string; channelId: string; name: string | null; personUserId: string },
): Promise<{ threadId: string }> => {
  const room = await requireDirectRoom(tx, input)
  return await openRoomConversation(tx, room, input.name)
}

/** A source with no trigger thread of its own (D5), as a binding row names it. */
export type BoundSource =
  | { kind: 'project'; projectId: string }
  | { kind: 'workflow'; workflowInstallationId: string }
  | { kind: 'crm_watches' }
  | { kind: 'newsletter_subscribers' }

const sourceColumns = (source: BoundSource) => ({
  kind: source.kind,
  projectId: source.kind === 'project' ? source.projectId : null,
  workflowInstallationId: source.kind === 'workflow' ? source.workflowInstallationId : null,
})

/** Nothing crosses teams: a project or workflow is bound only in a DM of its own team. */
const sourceIsInRoomTeam = async (tx: Tx, room: AgentDirectRoom, source: BoundSource): Promise<boolean> => {
  if (source.kind === 'project') {
    return await tx.project.count({ where: {
      id: source.projectId, organizationId: room.organizationId, deletedAt: null,
      AND: [projectInTeamWhere(room.teamId)],
    } }) > 0
  }
  if (source.kind === 'workflow') {
    return await tx.workflowInstallationV2.count({ where: {
      id: source.workflowInstallationId,
      revision: { definition: { organizationId: room.organizationId, teamId: room.teamId } },
    } }) > 0
  }
  return true
}

/**
 * The conversation a source reports into in one agent DM, created on first
 * use in the DM person's name. Runs under a transaction-scoped advisory lock on
 * (channel, agent, source), so two first reports at once open one conversation
 * and leave no orphan thread: the second waits, then finds the first's row.
 */
export const ensureBoundConversation = async (
  tx: Tx,
  input: { agentId: string; channelId: string; personUserId: string } & BoundSource,
): Promise<{ threadId: string; created: boolean }> => {
  assertTransactionClient(tx)
  const columns = sourceColumns(input)
  const lockKey = ['agent-conversation-binding', input.channelId, input.agentId, columns.kind,
    columns.projectId ?? '', columns.workflowInstallationId ?? ''].join(':')
  await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtextextended(${lockKey}, 0))`
  const existing = await tx.agentConversationBinding.findFirst({
    where: { channelId: input.channelId, agentId: input.agentId, ...columns },
    select: { threadId: true },
  })
  if (existing) return { threadId: existing.threadId, created: false }

  const room = await requireDirectRoom(tx, input)
  if (!await sourceIsInRoomTeam(tx, room, input)) {
    throw new AgentSourceConversationError('source_outside_room', 'The source is not in this DM\'s team.')
  }
  const { threadId } = await openRoomConversation(tx, room, null)
  await tx.agentConversationBinding.create({
    data: { channelId: room.channelId, agentId: room.agentId, threadId, ...columns },
  })
  return { threadId, created: true }
}
