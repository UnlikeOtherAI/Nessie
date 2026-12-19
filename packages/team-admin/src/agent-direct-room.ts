import { Prisma } from '@prisma/client'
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
 * `agentDirectRoomSql` is its SQL twin.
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
 * `loadAgentDirectRoom` as SQL over a channel id, for counts over many rooms
 * (`roomCountedThreadSql`): true exactly when that function returns a room.
 * Clause by clause it asks the same:
 *
 * - the room is live and has a project, whose owning team exists
 *   (`projectOwningTeamId`: the project's own team, else its first unmanaged
 *   team);
 * - the key names one person as `soleReaderCandidateOf` reads it — a
 *   Personal Assistant's (`pa:{org}:{user}:{team}`) or global agent's
 *   (`gagent:{slug}:{org}:{user}:{team}`) home of its system type, or with no
 *   system type a private agent's home (`agent:{org}:{owner}:{agent}`) or a
 *   shared-agent DM (`{org}:{team}:{person}:agent:{agent}`); no segment empty,
 *   the organisation the room's own. An external agent's DM, a self-DM and a
 *   group DM name nobody;
 * - the membership is that person alone (`soleReaderOfChannel`);
 * - exactly one agent is bound, no bound agent is deleted, and a key that names
 *   its agent names that one (`keyAgreesWithAgent`).
 *
 * `test/room-counted-thread-db.test.ts` holds the two to one answer.
 */
export const agentDirectRoomSql = (channelId: Prisma.Sql): Prisma.Sql => Prisma.sql`EXISTS (
  SELECT 1
  FROM channels dm
  CROSS JOIN LATERAL (SELECT string_to_array(dm.dm_key, ':') AS parts) k
  CROSS JOIN LATERAL (SELECT
    CASE
      WHEN dm.system_channel_type = 'personal_assistant' THEN CASE
        WHEN cardinality(k.parts) = 4 AND k.parts[1] = 'pa' AND k.parts[2] = dm.organization_id::text THEN k.parts[3] END
      WHEN dm.system_channel_type = 'system_agent' THEN CASE
        WHEN cardinality(k.parts) = 5 AND k.parts[1] = 'gagent' AND k.parts[3] = dm.organization_id::text THEN k.parts[4] END
      WHEN dm.system_channel_type IS NULL THEN CASE
        WHEN cardinality(k.parts) = 4 AND k.parts[1] = 'agent' AND k.parts[2] = dm.organization_id::text THEN k.parts[3]
        WHEN cardinality(k.parts) = 5 AND k.parts[4] = 'agent' AND k.parts[1] = dm.organization_id::text THEN k.parts[3] END
    END AS person,
    CASE
      WHEN cardinality(k.parts) = 4 AND k.parts[1] = 'agent' THEN k.parts[4]
      WHEN cardinality(k.parts) = 5 AND k.parts[4] = 'agent' THEN k.parts[5]
    END AS keyed_agent) who
  CROSS JOIN LATERAL (SELECT
      MIN(b.agent_id::text) AS agent_id,
      COUNT(DISTINCT b.agent_id) AS agents,
      COUNT(*) FILTER (WHERE a.deleted_at IS NOT NULL) AS deleted
    FROM agent_bindings b JOIN agents a ON a.id = b.agent_id
    WHERE b.channel_id = dm.id) bound
  WHERE dm.id = ${channelId}
    AND dm.deleted_at IS NULL
    AND dm.archived_at IS NULL
    AND dm.project_id IS NOT NULL
    AND '' <> ALL (k.parts)
    AND who.person IS NOT NULL
    AND (SELECT COUNT(*) FROM channel_members cm WHERE cm.channel_id = dm.id) = 1
    AND EXISTS (SELECT 1 FROM channel_members cm WHERE cm.channel_id = dm.id AND cm.user_id::text = who.person)
    AND bound.agents = 1
    AND bound.deleted = 0
    AND (who.keyed_agent IS NULL OR who.keyed_agent = bound.agent_id)
    AND EXISTS (SELECT 1 FROM projects p WHERE p.id = dm.project_id AND (p.team_id IS NOT NULL
      OR EXISTS (SELECT 1 FROM teams ot WHERE ot.project_id = p.id AND NOT ot.system_managed)))
)`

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
 * `id` is given by a caller whose request names it, so a retry of that
 * request collides instead of opening a second conversation.
 */
export const openRoomConversation = async (
  db: PrismaLike,
  room: Pick<AgentDirectRoom, 'agentId' | 'channelId' | 'personUserId'>,
  title: string | null | undefined,
  id?: string,
): Promise<{ threadId: string }> => {
  const named = title?.trim()
  const thread = await db.thread.create({
    data: {
      ...(id ? { id } : {}),
      agentId: room.agentId,
      channelId: room.channelId,
      startedByUserId: room.personUserId,
      title: named ? boundTypedConversationTitle(named) : null,
    },
    select: { id: true },
  })
  return { threadId: thread.id }
}
