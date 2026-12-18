import type { AgentTriggerType, Prisma, PrismaClient } from '@prisma/client'
import { isTriggerVisibleTo, triggerSetUpBy } from '@nessie/db'
import type { AgentConversationSourceKind } from '@nessie/schemas'

import type { PrismaLike } from './agent-conversation-access.js'
import { loadAgentDirectRoom, type AgentDirectRoom } from './agent-direct-room.js'
import {
  conversationSourceTriggerWhere, isConversationSourceTrigger, isStandingTrigger, sourceTriggerCandidateSelect,
  triggerSkipsWhenEmpty,
} from './agent-source-trigger.js'
import { triggerReportThreadId } from './agent-trigger-route.js'
import { canReadMailRoutingTrigger, hasMailRoutingTrigger } from './mail-routing-trigger-access.js'
import { listAccessibleProjectIds } from './project-structure.js'
import { readsWorkflowDefinitions } from './workflow-v2-context.js'

/**
 * What reports into an agent DM's conversations
 * (docs/plans/2026-12-17-agent-conversation-organisation.md → D3, "Shared
 * contract"), read by one loader for every reader of it: the conversation
 * list's `source`, the run's note, the move and `listConversationSources`.
 *
 * - Every source: the conversation-source triggers (`isConversationSourceTrigger`)
 *   whose route (`report_thread_id ?? target_thread_id`) is there, and the
 *   binding rows. Each says whether it is `standing` (a binding, or a standing
 *   trigger): only a standing one makes a conversation a source's own.
 * - One fixed order, read from these rows alone: project bindings, other
 *   bindings, then triggers; the newest made first within each. The list's
 *   `source` is the first standing one.
 * - Whoever set a source up, it is listed; one the viewer may not read is named
 *   only by its kind (`name: null`). A project is named, and its id given, only
 *   when the viewer may open it now as a member — the rule ticket work uses,
 *   with no organisation-admin shortcut.
 */

/** The wire record's kinds, plus `manual`, which a conversation lists but never takes as its own `source`. */
export type ConversationSourceKind = AgentConversationSourceKind | 'manual'

export type ConversationSource = {
  /** A trigger id or an `agent_conversation_bindings` id. */
  id: string
  kind: ConversationSourceKind
  /** Null when the viewer may not read it, or it has no name; draw the kind's own label. */
  name: string | null
  /** The conversation it reports into now. */
  threadId: string
  /** The bound project, only when the viewer may open it now. */
  projectId: string | null
}

/** Who is asking: the DM's own person is the only reader the room has. */
export type ConversationSourceViewer = {
  isOrganizationAdmin?: boolean
  organizationId: string
  teamId: string
  /** Carried to the mailbox-rule gate, as the trigger pages carry it. */
  uoaMembershipVerified?: boolean
  userId: string
}

/** A source as the loader reads it: listed, plus where it came from, whether it stands and whether it may move. */
export type RoomSource = ConversationSource & {
  origin: 'trigger' | 'binding'
  skipsWhenEmpty: boolean
  /** Keeps reporting on its own: a binding, or a standing trigger (`isStandingTrigger`). */
  standing: boolean
}

const triggerKind = (type: AgentTriggerType): ConversationSourceKind =>
  type === 'manual' ? 'manual' : type === 'scheduled' || type === 'interval' ? 'schedule' : 'event'

/**
 * Whether the viewer reads this trigger's name. A mailbox rule follows its own
 * gate, which needs live access to the connection
 * (`canReadMailRoutingTrigger`). Any other: whoever set it up
 * (`triggerSetUpBy`), else an organisation admin, for a trigger today's
 * trigger pages show them (`isTriggerVisibleTo`: never another's private one).
 */
const canNameTrigger = async (
  db: PrismaLike,
  trigger: { agentId: string | null; config: unknown; id: string; type: AgentTriggerType },
  viewer: ConversationSourceViewer,
): Promise<boolean> => {
  if (hasMailRoutingTrigger(trigger.config)) {
    return await canReadMailRoutingTrigger(db as PrismaClient, viewer, trigger)
  }
  if (triggerSetUpBy(trigger) === viewer.userId) return true
  return viewer.isOrganizationAdmin === true && isTriggerVisibleTo(trigger, viewer.userId)
}

/** What a room's sources are narrowed to. */
export type RoomSourceFilter = {
  /** Only what reports into this conversation. */
  threadId?: string | undefined
  /** Only these sources. */
  ids?: readonly string[] | undefined
}

/** Which rows one read covers: a room narrowed by a filter, or the conversations on a page. */
type SourceScope = {
  triggers: Prisma.AgentTriggerWhereInput
  bindings: Prisma.AgentConversationBindingWhereInput
}

/** The room's conversation-source triggers, narrowed by `filter`. */
const roomTriggerWhere = (room: AgentDirectRoom, filter: RoomSourceFilter): Prisma.AgentTriggerWhereInput => ({
  AND: [
    conversationSourceTriggerWhere(),
    { agentId: room.agentId, targetChannelId: room.channelId },
    filter.threadId === undefined
      ? { OR: [{ reportThreadId: { not: null } }, { targetThreadId: { not: null } }] }
      : { OR: [{ reportThreadId: filter.threadId }, { reportThreadId: null, targetThreadId: filter.threadId }] },
    ...(filter.ids === undefined ? [] : [{ id: { in: [...filter.ids] } }]),
  ],
})

const roomBindingWhere = (
  room: AgentDirectRoom,
  filter: RoomSourceFilter,
): Prisma.AgentConversationBindingWhereInput => ({
  channelId: room.channelId,
  agentId: room.agentId,
  ...(filter.threadId === undefined ? {} : { threadId: filter.threadId }),
  ...(filter.ids === undefined ? {} : { id: { in: [...filter.ids] } }),
})

const roomScope = (room: AgentDirectRoom, filter: RoomSourceFilter): SourceScope => ({
  triggers: roomTriggerWhere(room, filter), bindings: roomBindingWhere(room, filter),
})

/** The sources of the conversations on one page: what reports into any of them. */
export const threadsSourceScope = (threadIds: readonly string[]): SourceScope => ({
  triggers: { AND: [conversationSourceTriggerWhere(), { OR: [
    { reportThreadId: { in: [...threadIds] } },
    { reportThreadId: null, targetThreadId: { in: [...threadIds] } },
  ] }] },
  bindings: { threadId: { in: [...threadIds] } },
})

/** Lower ranks first: project bindings, other bindings, then triggers. */
const rankOf = (source: Pick<RoomSource, 'origin' | 'kind'>): number =>
  source.origin === 'trigger' ? 2 : source.kind === 'project' ? 0 : 1

/**
 * Every source in `scope`, in the fixed order, as `viewer` may see it (null:
 * nobody's names). Trigger names are drawn only when `nameTriggers` asks, so a
 * page of conversations is read in a fixed number of queries: the triggers, the
 * bindings, and the viewer's projects when a project is bound.
 */
export const loadSources = async (
  db: PrismaLike,
  scope: SourceScope,
  viewer: ConversationSourceViewer | null,
  options: { nameTriggers: boolean },
): Promise<RoomSource[]> => {
  const [triggers, bindings] = await Promise.all([
    db.agentTrigger.findMany({
      where: scope.triggers,
      select: { ...sourceTriggerCandidateSelect, id: true, name: true, createdAt: true, reportThreadId: true,
        targetThreadId: true },
    }),
    db.agentConversationBinding.findMany({
      where: scope.bindings,
      select: {
        id: true, kind: true, threadId: true, createdAt: true, projectId: true,
        project: { select: { name: true } },
        workflowInstallation: { select: { revision: { select: { definition: {
          select: { name: true, organizationId: true, teamId: true },
        } } } } },
      },
    }),
  ])
  const readableProjects = viewer && bindings.some((binding) => binding.projectId)
    ? new Set(await listAccessibleProjectIds(db as Pick<PrismaClient, 'project'>,
      { ...viewer, isOrganizationAdmin: false }))
    : new Set<string>()
  const fromTriggers = await Promise.all(triggers.filter(isConversationSourceTrigger)
    .flatMap((trigger) => {
      const route = triggerReportThreadId(trigger)
      return route === null ? [] : [{ trigger, route }]
    })
    .map(async ({ trigger, route }) => ({ at: trigger.createdAt.getTime(), source: {
      id: trigger.id, kind: triggerKind(trigger.type), origin: 'trigger', threadId: route, projectId: null,
      name: viewer && options.nameTriggers && await canNameTrigger(db, trigger, viewer)
        ? trigger.name?.trim() || null : null,
      skipsWhenEmpty: triggerSkipsWhenEmpty(trigger.config), standing: isStandingTrigger(trigger),
    } satisfies RoomSource })))
  const fromBindings = bindings.map((binding) => {
    const project = binding.projectId !== null && readableProjects.has(binding.projectId) ? binding.projectId : null
    const definition = binding.workflowInstallation?.revision.definition
    // A workflow is named to whoever reads the team's workflow definitions today, in that team.
    const workflowName = viewer && definition
      && readsWorkflowDefinitions({ isOrganizationAdmin: viewer.isOrganizationAdmin ?? false })
      && definition.organizationId === viewer.organizationId && definition.teamId === viewer.teamId
      ? definition.name : null
    return { at: binding.createdAt.getTime(), source: {
      id: binding.id, kind: binding.kind as AgentConversationSourceKind, origin: 'binding', threadId: binding.threadId,
      projectId: project, name: project ? binding.project?.name ?? null : workflowName,
      skipsWhenEmpty: false, standing: true,
    } satisfies RoomSource }
  })
  return [...fromBindings, ...fromTriggers]
    .sort((a, b) => rankOf(a.source) - rankOf(b.source) || b.at - a.at || (a.source.id < b.source.id ? 1 : -1))
    .map(({ source }) => source)
}

/**
 * The ids `loadRoomSources` would answer with, by the same predicates and
 * without naming anything: what a writer locks before it reads the sources
 * for real.
 */
export const loadRoomSourceIds = async (
  db: PrismaLike,
  room: AgentDirectRoom,
  filter: RoomSourceFilter = {},
): Promise<{ triggerIds: string[]; bindingIds: string[] }> => {
  const [triggers, bindings] = await Promise.all([
    db.agentTrigger.findMany({ where: roomTriggerWhere(room, filter), select: { id: true } }),
    db.agentConversationBinding.findMany({ where: roomBindingWhere(room, filter), select: { id: true } }),
  ])
  return { triggerIds: triggers.map((row) => row.id), bindingIds: bindings.map((row) => row.id) }
}

/** Every source of one room, narrowed by `filter`, in the fixed order (`loadSources`). */
export const loadRoomSources = async (
  db: PrismaLike,
  room: AgentDirectRoom,
  viewer: ConversationSourceViewer,
  filter: RoomSourceFilter = {},
): Promise<RoomSource[]> => loadSources(db, roomScope(room, filter), viewer, { nameTriggers: true })

/**
 * The room a viewer may ask about: an agent's one-person DM in the viewer's
 * own team, whose person they are. Anyone else gets null, never a hint.
 */
export const loadViewerDirectRoom = async (
  db: PrismaLike,
  channelId: string,
  viewer: ConversationSourceViewer,
): Promise<AgentDirectRoom | null> => {
  const room = await loadAgentDirectRoom(db, channelId)
  return room && room.personUserId === viewer.userId && room.organizationId === viewer.organizationId
    && room.teamId === viewer.teamId ? room : null
}

/**
 * What reports into one conversation, or into every conversation of one agent
 * DM, in the fixed order. Null when the room is not an agent DM with this viewer, so a caller
 * answers as it would for a room it cannot see.
 */
export const listConversationSources = async (
  db: PrismaLike,
  input: { viewer: ConversationSourceViewer } & ({ threadId: string } | { channelId: string }),
): Promise<ConversationSource[] | null> => {
  const threadId = 'threadId' in input ? input.threadId : undefined
  const channelId = 'channelId' in input
    ? input.channelId
    : (await db.thread.findUnique({ where: { id: input.threadId }, select: { channelId: true } }))?.channelId
  if (!channelId) return null
  const room = await loadViewerDirectRoom(db, channelId, input.viewer)
  if (!room) return null
  const sources = await loadRoomSources(db, room, input.viewer, { threadId })
  return sources.map(({ id, kind, name, threadId: route, projectId }) =>
    ({ id, kind, name, threadId: route, projectId }))
}
