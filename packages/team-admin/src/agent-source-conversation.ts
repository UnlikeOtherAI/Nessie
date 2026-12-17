import type { Prisma } from '@prisma/client'
import { projectInTeamWhere, triggerSetUpBy } from '@nessie/db'

import { loadAgentDirectRoom, openRoomConversation, type AgentDirectRoom } from './agent-direct-room.js'
import { isStandingTrigger, sourceTriggerCandidateSelect, triggerSkipsWhenEmpty } from './agent-source-trigger.js'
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
  isOccurrenceThread, occurrenceThreadSql, triggerReportThreadId, triggerReportsIntoThreadWhere,
} from './agent-trigger-route.js'
export {
  conversationSourceTriggerWhere, isConversationSourceTrigger, isStandingTrigger, sourceTriggerCandidateSelect,
  standingTriggerWhere, triggerSkipsWhenEmpty, type SourceTriggerCandidate,
} from './agent-source-trigger.js'
export {
  isOrdinaryRoomConversation, ordinaryConversationRefusal, type OrdinaryConversationRefusal,
} from './agent-ordinary-conversation.js'
export {
  automaticTitleThreadWhere, isReportedInto, isThreadReportedInto, notWorkspaceThreadWhere, reportedIntoThreadWhere,
  type ReportedIntoFacts,
} from './agent-reported-conversation.js'
export {
  listConversationSources, type ConversationSource, type ConversationSourceKind, type ConversationSourceViewer,
} from './agent-conversation-sources.js'
export { AgentSourceConversationError, assertTransactionClient } from './agent-source-transaction.js'
export { reconcileTriggerConversations } from './agent-trigger-conversation-reconcile.js'
export {
  moveConversationUpdates, type MoveConversationActor, type MoveConversationUpdatesOutcome, type MoveRefusalReason,
  type MovedConversationSource,
} from './agent-conversation-move.js'

type Tx = Prisma.TransactionClient

const requireDirectRoom = async (
  tx: Tx,
  input: { agentId: string; channelId: string; personUserId?: string },
): Promise<AgentDirectRoom> => {
  const room = await loadAgentDirectRoom(tx, input.channelId)
  if (!room || room.agentId !== input.agentId) {
    throw new AgentSourceConversationError('not_agent_direct_room', 'Not this agent\'s DM with one person.')
  }
  if (input.personUserId !== undefined && room.personUserId !== input.personUserId) {
    throw new AgentSourceConversationError('not_room_person', 'Not the person this DM is with.')
  }
  return room
}

/**
 * A standing trigger's own conversation in its agent DM, opened in the
 * transaction that creates the trigger (or opens a fresh one for a new
 * target) and stored as its `report_thread_id`. Everything is read from the
 * trigger: its room, agent and person, and its title — the trigger's name when
 * the DM's own person set it up (`triggerSetUpBy`), else untitled, and the
 * list supplies a neutral label for its kind. Instructions are never a title.
 * A trigger that already has a report thread keeps it.
 */
export const openTriggerConversation = async (
  tx: Tx,
  input: { triggerId: string },
): Promise<{ threadId: string; created: boolean }> => {
  assertTransactionClient(tx)
  const trigger = await tx.agentTrigger.findUnique({
    where: { id: input.triggerId },
    select: { ...sourceTriggerCandidateSelect, name: true, reportThreadId: true, targetChannelId: true },
  })
  if (!trigger || !isStandingTrigger(trigger)) {
    throw new AgentSourceConversationError('not_standing', 'Only a standing trigger gets a conversation.')
  }
  if (trigger.reportThreadId) return { threadId: trigger.reportThreadId, created: false }
  if (!trigger.targetChannelId || !trigger.agentId) {
    throw new AgentSourceConversationError('not_agent_direct_room', 'The trigger has no agent DM.')
  }
  const room = await requireDirectRoom(tx, { agentId: trigger.agentId, channelId: trigger.targetChannelId })
  const title = triggerSetUpBy(trigger) === room.personUserId ? trigger.name : null
  const { threadId } = await openRoomConversation(tx, room, title)
  await tx.agentTrigger.update({ where: { id: input.triggerId }, data: { reportThreadId: threadId } })
  return { threadId, created: true }
}

/**
 * Where a new trigger reports: `own`, a conversation of its own; `here`, the
 * thread it was set up in ("post it here").
 */
export type TriggerConversationChoice = 'own' | 'here'

/**
 * `own` unless the caller named a thread: a trigger set up from inside a chat
 * says where it was asked, one set up from a room (the editor, the API) says
 * nothing and gets its own conversation.
 */
export const defaultTriggerConversation = (input: { targetThreadId?: string | null }): TriggerConversationChoice =>
  input.targetThreadId ? 'here' : 'own'

/**
 * Where a trigger just written in this transaction reports, decided here for
 * every creation path. Outside an agent's one-person DM, and for anything
 * that is not a standing trigger, nothing is stored: it reports at its target,
 * as it always has. `here` is stored as a report thread equal to the target,
 * so a later destination edit clears it like any other route. Returns the
 * thread the trigger now reports into.
 */
export const placeTriggerConversation = async (
  tx: Tx,
  input: { triggerId: string; conversation: TriggerConversationChoice },
): Promise<{ threadId: string | null; created: boolean }> => {
  assertTransactionClient(tx)
  const trigger = await tx.agentTrigger.findUnique({
    where: { id: input.triggerId },
    select: { ...sourceTriggerCandidateSelect, reportThreadId: true, targetChannelId: true, targetThreadId: true },
  })
  if (!trigger) throw new AgentSourceConversationError('not_standing', 'The trigger does not exist.')
  const unchanged = { threadId: trigger.reportThreadId ?? trigger.targetThreadId, created: false }
  if (!isStandingTrigger(trigger) || !trigger.agentId || !trigger.targetChannelId) return unchanged
  const room = await loadAgentDirectRoom(tx, trigger.targetChannelId)
  if (!room || room.agentId !== trigger.agentId) return unchanged
  if (input.conversation === 'own') return openTriggerConversation(tx, { triggerId: input.triggerId })
  if (!trigger.targetThreadId) return unchanged
  await tx.agentTrigger.update({ where: { id: input.triggerId }, data: { reportThreadId: trigger.targetThreadId } })
  return { threadId: trigger.targetThreadId, created: false }
}

/**
 * An edit that names the thread a trigger already reports to — what every
 * reader was given as its `targetThreadId` — is no change of destination: the
 * destination fields are dropped, so the target, its approvals and the launch
 * revision stay as they are.
 */
export const withoutUnchangedDestination = <T extends { targetChannelId?: string | null; targetThreadId?: string | null }>(
  existing: { reportThreadId: string | null; targetChannelId: string | null; targetThreadId: string | null },
  input: T,
): T => {
  const reportsTo = existing.reportThreadId ?? existing.targetThreadId
  if (!input.targetThreadId || input.targetThreadId !== reportsTo) return input
  if (input.targetChannelId !== undefined && input.targetChannelId !== existing.targetChannelId) return input
  const unchanged = { ...input }
  delete unchanged.targetChannelId
  delete unchanged.targetThreadId
  return unchanged
}

/** What a trigger was before an edit, for `followTriggerDestination`. */
export type TriggerDestinationBefore = {
  config: unknown
  targetChannelId: string | null
  targetThreadId: string | null
}

/**
 * After an edit in this transaction: a real destination edit (another room or
 * thread), or turning `skipWhenEmpty` off, opens a fresh conversation when the
 * trigger is a standing one in an agent DM. The database has already cleared
 * the old route (`agent_trigger_report_thread_follows_target`). Any other edit
 * leaves the route alone, including a trigger that reports at its target
 * because it was set up before conversations existed.
 */
export const followTriggerDestination = async (
  tx: Tx,
  input: { triggerId: string; before: TriggerDestinationBefore; conversation?: TriggerConversationChoice },
): Promise<void> => {
  const after = await tx.agentTrigger.findUnique({
    where: { id: input.triggerId },
    select: { config: true, reportThreadId: true, targetChannelId: true, targetThreadId: true },
  })
  if (!after || after.reportThreadId) return
  const moved = after.targetChannelId !== input.before.targetChannelId
    || after.targetThreadId !== input.before.targetThreadId
  const readsItsThreadNoLonger = triggerSkipsWhenEmpty(input.before.config) && !triggerSkipsWhenEmpty(after.config)
  if (!moved && !readsItsThreadNoLonger) return
  await placeTriggerConversation(tx, { triggerId: input.triggerId, conversation: input.conversation ?? 'own' })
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

/**
 * Nothing crosses teams: a project or workflow is bound only in a DM of its
 * own team, and a project only while it is live (not deleted, not archived).
 */
const sourceIsInRoomTeam = async (tx: Tx, room: AgentDirectRoom, source: BoundSource): Promise<boolean> => {
  if (source.kind === 'project') {
    return await tx.project.count({ where: {
      id: source.projectId, organizationId: room.organizationId, deletedAt: null, archivedAt: null,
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
 * use in the DM person's name. Under a transaction-scoped advisory lock on
 * (channel, agent, source), the room, its person and the source are checked
 * every time, before an existing binding is returned: two first reports at
 * once open one conversation, and a room or project that is no longer what it
 * was is refused rather than reported into.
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

  const room = await requireDirectRoom(tx, input)
  if (!await sourceIsInRoomTeam(tx, room, input)) {
    throw new AgentSourceConversationError('source_outside_room', 'The source is not a live source of this DM\'s team.')
  }
  const existing = await tx.agentConversationBinding.findFirst({
    where: { channelId: room.channelId, agentId: room.agentId, ...columns },
    select: { threadId: true },
  })
  if (existing) return { threadId: existing.threadId, created: false }

  const { threadId } = await openRoomConversation(tx, room, null)
  await tx.agentConversationBinding.create({
    data: { channelId: room.channelId, agentId: room.agentId, threadId, ...columns },
  })
  return { threadId, created: true }
}
