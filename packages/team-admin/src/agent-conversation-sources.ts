import type { AgentTriggerType, Prisma, PrismaClient } from '@prisma/client'
import { isTriggerVisibleTo, triggerSetUpBy } from '@nessie/db'
import type { AgentConversationSourceKind } from '@nessie/schemas'

import type { PrismaLike } from './agent-conversation-access.js'
import { loadAgentDirectRoom, type AgentDirectRoom } from './agent-direct-room.js'
import {
  conversationSourceTriggerWhere, isConversationSourceTrigger, sourceTriggerCandidateSelect, triggerSkipsWhenEmpty,
} from './agent-source-trigger.js'
import { triggerReportThreadId } from './agent-trigger-route.js'
import { canReadMailRoutingTrigger, hasMailRoutingTrigger } from './mail-routing-trigger-access.js'
import { isProjectAccessibleToUser } from './project-structure.js'
import { readsWorkflowDefinitions } from './workflow-v2-context.js'

/**
 * What reports into an agent DM's conversations
 * (docs/plans/2026-12-17-agent-conversation-organisation.md → D3): the
 * conversation-source triggers (`isConversationSourceTrigger`) whose route
 * (`report_thread_id ?? target_thread_id`) is there, and the binding rows.
 * Whoever set a source up, it is listed; one the viewer may not read is named
 * only by its kind (`name: null`).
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

/** A source as the move reads it: listed, plus where it came from and whether it may move. */
export type RoomSource = ConversationSource & { origin: 'trigger' | 'binding'; skipsWhenEmpty: boolean }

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

const bindingName = async (
  db: PrismaLike,
  binding: {
    project: { id: string; name: string } | null
    workflowInstallation: { revision: { definition: { name: string; organizationId: string; teamId: string } } } | null
  },
  viewer: ConversationSourceViewer,
): Promise<string | null> => {
  if (binding.project) {
    const readable = await isProjectAccessibleToUser(db,
      { ...viewer, isOrganizationAdmin: viewer.isOrganizationAdmin ?? false }, binding.project.id)
    return readable ? binding.project.name : null
  }
  const definition = binding.workflowInstallation?.revision.definition
  if (definition) {
    // Named to whoever reads the team's workflow definitions today, in that team.
    return readsWorkflowDefinitions({ isOrganizationAdmin: viewer.isOrganizationAdmin ?? false })
      && definition.organizationId === viewer.organizationId && definition.teamId === viewer.teamId
      ? definition.name : null
  }
  return null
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

/** Every source of one room, narrowed by `filter`, in creation order. */
export const loadRoomSources = async (
  db: PrismaLike,
  room: AgentDirectRoom,
  viewer: ConversationSourceViewer,
  filter: RoomSourceFilter = {},
): Promise<RoomSource[]> => {
  const [triggers, bindings] = await Promise.all([
    db.agentTrigger.findMany({
      where: roomTriggerWhere(room, filter),
      orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
      select: { ...sourceTriggerCandidateSelect, id: true, name: true, reportThreadId: true, targetThreadId: true },
    }),
    db.agentConversationBinding.findMany({
      where: roomBindingWhere(room, filter),
      orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
      select: {
        id: true, kind: true, threadId: true,
        project: { select: { id: true, name: true } },
        workflowInstallation: { select: { revision: { select: { definition: {
          select: { name: true, organizationId: true, teamId: true },
        } } } } },
      },
    }),
  ])
  const fromTriggers = await Promise.all(triggers.filter(isConversationSourceTrigger)
    .flatMap((trigger) => {
      const route = triggerReportThreadId(trigger)
      return route === null ? [] : [{ trigger, route }]
    })
    .map(async ({ trigger, route }): Promise<RoomSource> => ({
      id: trigger.id, kind: triggerKind(trigger.type), origin: 'trigger', threadId: route,
      name: await canNameTrigger(db, trigger, viewer) ? trigger.name?.trim() || null : null,
      skipsWhenEmpty: triggerSkipsWhenEmpty(trigger.config),
    })))
  const fromBindings = await Promise.all(bindings.map(async (binding): Promise<RoomSource> => ({
    id: binding.id, kind: binding.kind as AgentConversationSourceKind, origin: 'binding', threadId: binding.threadId,
    name: await bindingName(db, binding, viewer), skipsWhenEmpty: false,
  })))
  return [...fromTriggers, ...fromBindings]
}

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
 * DM. Null when the room is not an agent DM with this viewer, so a caller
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
  return sources.map(({ id, kind, name, threadId: route }) => ({ id, kind, name, threadId: route }))
}
