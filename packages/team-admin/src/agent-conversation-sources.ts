import type { AgentTriggerType, Prisma } from '@prisma/client'
import { isTriggerVisibleTo, privateTriggerOwnerOf } from '@nessie/db'
import { extractTriggerLaunchOrigin } from '@nessie/runtime'
import type { AgentConversationSourceKind } from '@nessie/schemas'

import type { PrismaLike } from './agent-conversation-access.js'
import { loadAgentDirectRoom, type AgentDirectRoom } from './agent-direct-room.js'
import { triggerReportThreadId, triggerSkipsWhenEmpty } from './agent-trigger-route.js'
import { isProjectAccessibleToUser } from './project-structure.js'
import { liveTriggerWhere } from './trigger-done.js'

/**
 * What reports into an agent DM's conversations
 * (docs/plans/2026-12-17-agent-conversation-organisation.md → D3): the triggers
 * whose route (`report_thread_id ?? target_thread_id`) is there, and the
 * binding rows. Whoever set a source up, it is listed; one the viewer may not
 * read is named only by its kind (`name: null`).
 */
export type ConversationSource = {
  /** A trigger id or an `agent_conversation_bindings` id. */
  id: string
  kind: AgentConversationSourceKind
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
  userId: string
}

/** A source as the move reads it: listed, plus whether it may move. */
export type RoomSource = ConversationSource & { origin: 'trigger' | 'binding'; skipsWhenEmpty: boolean }

const triggerKind = (type: AgentTriggerType): AgentConversationSourceKind =>
  type === 'scheduled' || type === 'interval' ? 'schedule' : 'event'

/**
 * The person who set a trigger up: its private owner, else the person its
 * launch origin records. The DM's person reads the name of what they set up;
 * an organisation admin reads what today's trigger pages show them.
 */
const canNameTrigger = (
  trigger: { agentId: string | null; config: unknown; type: AgentTriggerType },
  viewer: ConversationSourceViewer,
): boolean => {
  const setUpBy = privateTriggerOwnerOf(trigger) ?? extractTriggerLaunchOrigin(trigger.config)?.userId ?? null
  if (setUpBy === viewer.userId) return true
  return viewer.isOrganizationAdmin === true && isTriggerVisibleTo(trigger, viewer.userId)
}

/**
 * The room's triggers that report into its conversations and may be moved:
 * the agent's own, live (a done one-off is history), not platform-managed and
 * not a ticket's or a document's (those work in their own threads).
 */
const roomTriggerWhere = (room: AgentDirectRoom, threadId?: string): Prisma.AgentTriggerWhereInput => ({
  agentId: room.agentId,
  targetChannelId: room.channelId,
  retiredAt: null,
  managedSourceKey: null,
  crmWatchId: null,
  guestBookingAllocationId: null,
  personalSmsAccessId: null,
  workflowInstallationId: null,
  type: { notIn: ['ticket_changed', 'document_changed'] },
  AND: [
    liveTriggerWhere,
    threadId === undefined
      ? { OR: [{ reportThreadId: { not: null } }, { targetThreadId: { not: null } }] }
      : { OR: [{ reportThreadId: threadId }, { reportThreadId: null, targetThreadId: threadId }] },
  ],
})

const bindingName = async (
  db: PrismaLike,
  binding: {
    kind: string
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
    // A workflow is its team's design: named to a reader of that team only.
    return definition.organizationId === viewer.organizationId && definition.teamId === viewer.teamId
      ? definition.name : null
  }
  return null
}

/** Every source of one room, or of one of its conversations, in creation order. */
export const loadRoomSources = async (
  db: PrismaLike,
  room: AgentDirectRoom,
  viewer: ConversationSourceViewer,
  threadId?: string,
): Promise<RoomSource[]> => {
  const [triggers, bindings] = await Promise.all([
    db.agentTrigger.findMany({
      where: roomTriggerWhere(room, threadId),
      orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
      select: { id: true, agentId: true, config: true, name: true, reportThreadId: true, targetThreadId: true,
        type: true },
    }),
    db.agentConversationBinding.findMany({
      where: { channelId: room.channelId, agentId: room.agentId, ...(threadId === undefined ? {} : { threadId }) },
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
  const fromTriggers = triggers.flatMap((trigger): RoomSource[] => {
    const route = triggerReportThreadId(trigger)
    if (route === null) return []
    return [{
      id: trigger.id, kind: triggerKind(trigger.type), origin: 'trigger', threadId: route,
      name: canNameTrigger(trigger, viewer) ? trigger.name?.trim() || null : null,
      skipsWhenEmpty: triggerSkipsWhenEmpty(trigger.config),
    }]
  })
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
  const sources = await loadRoomSources(db, room, input.viewer, threadId)
  return sources.map(({ id, kind, name, threadId: route }) => ({ id, kind, name, threadId: route }))
}
