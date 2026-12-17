import { projectOwningTeamId } from '@nessie/db'
import { soleReaderOfChannel } from '@nessie/runtime'
import { parsePrivateAgentHomeKey, parseSharedAgentDmKey } from '@nessie/schemas'

import type { PrismaLike } from './agent-conversation-access.js'
import { boundTypedConversationTitle } from './conversation-title.js'

/**
 * An agent's DM with one person: the shared-agent DM, a private agent's home,
 * the Personal Assistant's DM and a global agent's home — the rooms whose
 * whole audience is one person, as `soleReaderOfChannel` already decides for
 * disclosure (the key names the person and the live membership is them alone),
 * with exactly one agent bound. The scope of
 * docs/plans/2026-12-17-agent-conversation-organisation.md: only here does a
 * standing source get a conversation of its own, because an ordinary
 * conversation in such a room has no audience beyond the room's.
 */
export type AgentDirectRoom = {
  agentId: string
  channelId: string
  organizationId: string
  personUserId: string
  /**
   * The team the room belongs to (`projectOwningTeamId` of its project, as
   * `resolveChannelOwningTeamId` answers it), never `Channel.teamId`: for the
   * Personal Assistant's DM and a global agent's home that is a hidden system
   * team.
   */
  teamId: string
}

/** The room's one bound agent, or null when none or several are bound. */
const soleBoundAgentId = (bindings: ReadonlyArray<{ agentId: string }>): string | null => {
  const agentIds = new Set(bindings.map((binding) => binding.agentId))
  const [agentId] = agentIds
  return agentIds.size === 1 && agentId ? agentId : null
}

/** A key that names its agent (private home, shared-agent DM) must name the bound one. */
const keyAgreesWithAgent = (dmKey: string | null, agentId: string): boolean => {
  const keyed = parsePrivateAgentHomeKey(dmKey)?.agentId ?? parseSharedAgentDmKey(dmKey)?.agentId ?? null
  return keyed === null || keyed === agentId
}

/**
 * The one-person agent DM a channel is, with its agent and person; null for
 * any other room. The room is live (not deleted, not archived: an archived room
 * is hidden from every conversation list) and so is its one agent.
 */
export const loadAgentDirectRoom = async (
  db: PrismaLike,
  channelId: string,
): Promise<AgentDirectRoom | null> => {
  const channel = await db.channel.findFirst({
    where: { id: channelId, deletedAt: null, archivedAt: null },
    select: {
      id: true,
      dmKey: true,
      organizationId: true,
      projectId: true,
      systemChannelType: true,
      // Two rows are enough to tell one member from several.
      members: { select: { userId: true }, take: 2 },
      agentBindings: { select: { agentId: true, agent: { select: { deletedAt: true } } } },
    },
  })
  if (!channel?.projectId) return null
  const personUserId = soleReaderOfChannel(channel)
  const agentId = soleBoundAgentId(channel.agentBindings)
  if (!personUserId || !agentId || !keyAgreesWithAgent(channel.dmKey, agentId)) return null
  if (channel.agentBindings.some((binding) => binding.agent.deletedAt !== null)) return null
  const teamId = await projectOwningTeamId(db, channel.projectId)
  if (!teamId) return null
  return { agentId, channelId: channel.id, organizationId: channel.organizationId, personUserId, teamId }
}

/**
 * Whether this channel is this agent's DM with one person, and whose. Null for
 * every other room: a shared room, a group DM, a dashboard chat, a Clients or
 * mailbox room, or a DM with another agent.
 */
export const resolveAgentDirectRoom = async (
  db: PrismaLike,
  input: { channelId: string; agentId: string },
): Promise<{ personUserId: string } | null> => {
  const room = await loadAgentDirectRoom(db, input.channelId)
  return room && room.agentId === input.agentId ? { personUserId: room.personUserId } : null
}

/**
 * A new conversation in an agent direct room, started in its person's name
 * (`startedByUserId`), so they may rename it (`renameThreadForUser`). Untitled
 * when no name is given: the list projects a label for it when it is read.
 */
export const openRoomConversation = async (
  db: PrismaLike,
  room: Pick<AgentDirectRoom, 'agentId' | 'channelId' | 'personUserId'>,
  title: string | null | undefined,
): Promise<{ threadId: string }> => {
  const named = title?.trim()
  const thread = await db.thread.create({
    data: {
      agentId: room.agentId,
      channelId: room.channelId,
      startedByUserId: room.personUserId,
      title: named ? boundTypedConversationTitle(named) : null,
    },
    select: { id: true },
  })
  return { threadId: thread.id }
}
