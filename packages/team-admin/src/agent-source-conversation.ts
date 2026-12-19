import { Prisma, type AgentTriggerType } from '@prisma/client'
import { projectInTeamWhere, triggerSetUpBy } from '@nessie/db'
import { soleReaderCandidateOf } from '@nessie/runtime'

import { loadAgentDirectRoom, openRoomConversation, type AgentDirectRoom } from './agent-direct-room.js'
import { isStandingTrigger, sourceTriggerCandidateSelect, triggerSkipsWhenEmpty } from './agent-source-trigger.js'
import { isOneOffSchedule } from './trigger-done.js'
import { AgentSourceConversationError, assertTransactionClient } from './agent-source-transaction.js'
import { hasMailRoutingTrigger } from './mail-routing-trigger-access.js'
import { ordinaryConversationRefusal } from './agent-ordinary-conversation.js'
import { TriggerConfigRefusalError } from './trigger-config-refusal.js'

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
  listConversationSources, loadRoomSources, loadViewerDirectRoom, type ConversationSource, type ConversationSourceKind,
  type ConversationSourceViewer,
} from './agent-conversation-sources.js'
export { AgentSourceConversationError, assertTransactionClient, lockLiveAgent } from './agent-source-transaction.js'
export { reconcileTriggerConversations } from './agent-trigger-conversation-reconcile.js'
export {
  announceConversationPlaces, announceFirstVisibleMessage, triggerConversationPlace, type ConversationPlace,
} from './agent-conversation-announce.js'
export {
  moveConversationUpdates, type MoveConversationActor, type MoveConversationUpdatesOutcome, type MoveRefusalReason,
  type MovedConversationSource,
} from './agent-conversation-move.js'
export {
  announceConversationMove, keyedUuid, MOVED_HERE_CARD_TEXT, requestConversationMove, type ConversationMoveAudit,
  type ConversationMoveRequest, type ConversationMoveRequestOutcome, type ConversationMoveRequestRefusal,
  type KeptBehindSource, type MovedSource,
} from './agent-conversation-move-request.js'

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
 * The trigger row, as a move locks it (`FOR NO KEY UPDATE`): a writer that
 * reads a route and then stores one waits for any other such writer.
 */
const lockTrigger = async (tx: Tx, triggerId: string): Promise<void> => {
  await tx.$queryRaw(Prisma.sql`SELECT id FROM agent_triggers WHERE id = ${triggerId}::uuid FOR NO KEY UPDATE`)
}

/**
 * A standing trigger's own conversation in its agent DM, opened in the
 * transaction that creates the trigger (or opens a fresh one for a new
 * target) and stored as its `report_thread_id`. Everything is read from the
 * trigger: its room, agent and person, and its title — the trigger's name when
 * the DM's own person set it up (`triggerSetUpBy`), else untitled, and the
 * list supplies a neutral label for its kind. A mailbox rule is untitled too:
 * its name may be read only with live access to the mailbox. Instructions are
 * never a title. A trigger that already has a report thread keeps it.
 *
 * The trigger row is locked before its route is read, so two openers give one
 * conversation, a move that committed first is kept, and a `skipWhenEmpty` set
 * meanwhile is seen (no conversation is opened for it).
 */
export const openTriggerConversation = async (
  tx: Tx,
  input: { triggerId: string },
): Promise<{ threadId: string; created: boolean }> => {
  assertTransactionClient(tx)
  await lockTrigger(tx, input.triggerId)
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
  const title = !hasMailRoutingTrigger(trigger.config) && triggerSetUpBy(trigger) === room.personUserId
    ? trigger.name
    : null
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
 * "Post it here" names a place only with a thread the caller named itself;
 * naming a room's General is enough. Asked where the caller's own choice is
 * known, before any default thread is filled in, so a home or General the
 * server picked never passes for one the caller chose.
 */
export const refuseHereWithoutThread = (
  input: { conversation?: TriggerConversationChoice | undefined; targetThreadId?: string | null | undefined },
): void => {
  if (input.conversation === 'here' && !input.targetThreadId) {
    throw new TriggerConfigRefusalError([{ path: 'targetThreadId',
      reason: 'Name the thread to post in, or choose a conversation of its own.' }])
  }
}

/**
 * Where a trigger just written in this transaction reports, decided here for
 * every creation path. Outside an agent's one-person DM, and for anything
 * that is not a standing trigger, nothing is stored: it reports at its target,
 * as it always has. `here` is stored as a report thread equal to the target,
 * so a later destination edit clears it like any other route; it must name
 * General or an ordinary conversation of the DM. Returns the
 * thread the trigger now reports into.
 */
export const placeTriggerConversation = async (
  tx: Tx,
  input: { triggerId: string; conversation: TriggerConversationChoice },
): Promise<{ threadId: string | null; created: boolean }> => {
  assertTransactionClient(tx)
  await lockTrigger(tx, input.triggerId)
  const trigger = await tx.agentTrigger.findUnique({
    where: { id: input.triggerId },
    select: { ...sourceTriggerCandidateSelect, reportThreadId: true, targetChannelId: true, targetThreadId: true },
  })
  if (!trigger) throw new AgentSourceConversationError('not_standing', 'The trigger does not exist.')
  const unchanged = { threadId: trigger.reportThreadId ?? trigger.targetThreadId, created: false }
  // A route already stored is never overwritten, by either choice: only a
  // destination edit clears it (in the database), and a move sets it.
  if (trigger.reportThreadId) return unchanged
  if (!isStandingTrigger(trigger) || !trigger.agentId || !trigger.targetChannelId) return unchanged
  const room = await loadAgentDirectRoom(tx, trigger.targetChannelId)
  if (!room || room.agentId !== trigger.agentId) return unchanged
  if (input.conversation === 'own') return openTriggerConversation(tx, { triggerId: input.triggerId })
  if (!trigger.targetThreadId) return unchanged
  // "Here" is General or a conversation people have with the agent, never a
  // ticket, document or event workspace or another kind of thread.
  const refusal = await ordinaryConversationRefusal(tx, room, trigger.targetThreadId)
  if (refusal !== null && refusal !== 'general') {
    throw new TriggerConfigRefusalError([{ path: 'targetThreadId',
      reason: 'That thread belongs to other work. Post in General or a conversation of this DM, or choose a conversation of its own.' }])
  }
  await tx.agentTrigger.update({ where: { id: input.triggerId }, data: { reportThreadId: trigger.targetThreadId } })
  return { threadId: trigger.targetThreadId, created: false }
}

/**
 * An edit that names the thread a trigger already reports to — what every
 * reader was given as its `targetThreadId` — is no change of destination: the
 * destination fields are dropped, so the target, its approvals and the launch
 * revision stay as they are.
 */
export const withoutUnchangedDestination = <T extends {
  targetChannelId?: string | null; targetThreadId?: string | null
}>(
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
  type: AgentTriggerType
  reportThreadId: string | null
  targetChannelId: string | null
  targetThreadId: string | null
}

/**
 * The route a destination edit writes beside its target. A thread the caller
 * named is not where the trigger reports (`withoutUnchangedDestination` dropped
 * that one), so the old route goes even when the thread is the stored target,
 * which the database does not read as a change.
 */
export const clearedByNamedThread = (
  input: { targetThreadId?: string | null | undefined },
): { reportThreadId?: null } =>
  input.targetThreadId ? { reportThreadId: null } : {}

/**
 * After an edit in this transaction: a real destination edit (another room or
 * thread than it reports to), turning `skipWhenEmpty` off, or making a one-off
 * repeat, opens a fresh conversation when the trigger is a standing one in an
 * agent DM. The old route is already cleared, by the database
 * (`agent_trigger_report_thread_follows_target`) or the edit
 * (`clearedByNamedThread`). Any other edit
 * leaves the route alone, including a trigger that reports at its target
 * because it was set up before conversations existed. The edit's transaction
 * takes the agent's row first (`lockLiveAgent`).
 */
export const followTriggerDestination = async (
  tx: Tx,
  input: { triggerId: string; before: TriggerDestinationBefore; conversation?: TriggerConversationChoice },
): Promise<{ threadId: string | null; created: boolean } | null> => {
  const after = await tx.agentTrigger.findUnique({
    where: { id: input.triggerId },
    select: { config: true, reportThreadId: true, targetChannelId: true, targetThreadId: true, type: true },
  })
  if (!after || after.reportThreadId) return null
  const moved = Boolean(input.before.reportThreadId)
    || after.targetChannelId !== input.before.targetChannelId
    || after.targetThreadId !== input.before.targetThreadId
  const readsItsThreadNoLonger = triggerSkipsWhenEmpty(input.before.config) && !triggerSkipsWhenEmpty(after.config)
  const nowRepeats = isOneOffSchedule(input.before) && !isOneOffSchedule(after)
  if (!moved && !readsItsThreadNoLonger && !nowRepeats) return null
  return placeTriggerConversation(tx, { triggerId: input.triggerId, conversation: input.conversation ?? 'own' })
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
 * A project of the room's team that was archived or deleted is an expected
 * outcome (`source_unavailable`); any other answer is the caller's mistake.
 */
const sourceStanding = async (
  tx: Tx,
  room: AgentDirectRoom,
  source: BoundSource,
): Promise<'live' | 'source_unavailable' | 'outside_room'> => {
  if (source.kind === 'project') {
    const project = await tx.project.findFirst({
      where: { id: source.projectId, organizationId: room.organizationId,
        AND: [projectInTeamWhere(room.teamId, room.personUserId)] },
      select: { archivedAt: true, deletedAt: true },
    })
    if (!project) return 'outside_room'
    return project.archivedAt || project.deletedAt ? 'source_unavailable' : 'live'
  }
  if (source.kind === 'workflow') {
    return await tx.workflowInstallationV2.count({ where: {
      id: source.workflowInstallationId,
      revision: { definition: { organizationId: room.organizationId, teamId: room.teamId } },
    } }) > 0 ? 'live' : 'outside_room'
  }
  return 'live'
}

/**
 * A room that was this agent's DM with this person and is no longer one: it
 * was archived or deleted, or its membership or agents changed. Its key still
 * names the person and the agent is still bound to it. Anything else is a room
 * that never was one, which is the caller's mistake.
 */
const isLapsedDirectRoom = async (
  tx: Tx,
  input: { agentId: string; channelId: string; personUserId: string },
): Promise<boolean> => {
  const channel = await tx.channel.findUnique({
    where: { id: input.channelId },
    select: {
      dmKey: true, organizationId: true, systemChannelType: true, agentBindings: { select: { agentId: true } },
    },
  })
  return channel !== null && soleReaderCandidateOf(channel) === input.personUserId
    && channel.agentBindings.some((binding) => binding.agentId === input.agentId)
}

/** Why a source has no conversation to report into: an expected outcome, not an error. */
export type BoundConversationRefusal = 'room_unavailable' | 'source_unavailable'

export type BoundConversationOutcome =
  | { outcome: 'conversation'; threadId: string; created: boolean }
  | { outcome: 'refused'; reason: BoundConversationRefusal }

/**
 * The conversation a source reports into in one agent DM, created on first
 * use in the DM person's name. Under a transaction-scoped advisory lock on
 * (channel, agent, source), the room, its person and the source are checked
 * every time, before an existing binding is returned: two first reports at
 * once open one conversation. A DM that lapsed (archived, deleted, no longer
 * one person's) or a project archived or deleted is refused with a reason;
 * a room that never was this DM, another person, or another team's source
 * throws, because the caller asked for something that cannot be.
 */
export const ensureBoundConversation = async (
  tx: Tx,
  input: { agentId: string; channelId: string; personUserId: string } & BoundSource,
): Promise<BoundConversationOutcome> => {
  assertTransactionClient(tx)
  const columns = sourceColumns(input)
  const lockKey = ['agent-conversation-binding', input.channelId, input.agentId, columns.kind,
    columns.projectId ?? '', columns.workflowInstallationId ?? ''].join(':')
  await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtextextended(${lockKey}, 0))`

  const live = await loadAgentDirectRoom(tx, input.channelId)
  if ((!live || live.agentId !== input.agentId) && await isLapsedDirectRoom(tx, input)) {
    return { outcome: 'refused', reason: 'room_unavailable' }
  }
  const room = await requireDirectRoom(tx, input)
  const standing = await sourceStanding(tx, room, input)
  if (standing === 'source_unavailable') return { outcome: 'refused', reason: 'source_unavailable' }
  if (standing === 'outside_room') {
    throw new AgentSourceConversationError('source_outside_room', 'The source is not a source of this DM\'s team.')
  }
  const existing = await tx.agentConversationBinding.findFirst({
    where: { channelId: room.channelId, agentId: room.agentId, ...columns },
    select: { threadId: true },
  })
  if (existing) return { outcome: 'conversation', threadId: existing.threadId, created: false }

  const { threadId } = await openRoomConversation(tx, room, null)
  await tx.agentConversationBinding.create({
    data: { channelId: room.channelId, agentId: room.agentId, threadId, ...columns },
  })
  return { outcome: 'conversation', threadId, created: true }
}
