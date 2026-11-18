import type { PrismaClient } from '@prisma/client'
import type { SupervisedConversation, SupervisedMemory } from '@nessie/schemas'

import {
  buildSupervisedConversationChannelWhere, buildSupervisedConversationThreadWhere, supervisorsMayReadThreadWhere,
} from './agent-record.js'

/**
 * What the supervisors' read returns (docs/standards/member-supervision.md).
 * Every function here assumes its caller already established that the reader
 * is an admin of the selected team and that the member is supervised in it
 * (the API's supervision routes); none of them asks either question again,
 * and none is reachable from the ordinary conversation, search or recall
 * paths.
 *
 * A room becomes readable when it first held one of the agents bound to it
 * now. Nothing said before that is readable — a conversation of people only
 * that later gains an agent keeps its earlier part private — and the notice
 * in the room is shown from the same moment.
 */

type SupervisedScope = { organizationId: string; teamId: string; memberUserId: string }
type SupervisionDb = Pick<PrismaClient, 'channel' | 'thread' | 'message' | 'thought' | 'agent' | 'supervisionCheckFailure'>

/** Bounds of the two lists: a person's recent conversations and memories, not an archive browser. */
export const SUPERVISED_CONVERSATION_LIMIT = 100
export const SUPERVISED_MEMORY_LIMIT = 100

type ReadableRoom = {
  id: string
  label: string
  readableFrom: Date
  agents: { id: string; name: string; personalAssistant: boolean }[]
  otherPeople: number
}

/** The member's readable rooms in the team, each with the moment it became readable. */
export const listSupervisedRooms = async (db: SupervisionDb, scope: SupervisedScope): Promise<ReadableRoom[]> => {
  const rooms = await db.channel.findMany({
    where: buildSupervisedConversationChannelWhere(scope),
    select: {
      id: true,
      label: true,
      agentBindings: { select: { createdAt: true, agent: { select: { id: true, name: true, agentKind: true } } } },
      members: { select: { userId: true } },
    },
  })
  return rooms.flatMap((room) => {
    const from = room.agentBindings.reduce<Date | null>(
      (earliest, binding) => (!earliest || binding.createdAt < earliest ? binding.createdAt : earliest), null)
    if (!from) return []
    const agents = new Map(room.agentBindings.map((binding) => [binding.agent.id, {
      name: binding.agent.name, personalAssistant: binding.agent.agentKind === 'personal_assistant',
    }]))
    return [{
      id: room.id,
      label: room.label,
      readableFrom: from,
      agents: [...agents].map(([id, agent]) => ({ id, ...agent })),
      otherPeople: room.members.filter((member) => member.userId !== scope.memberUserId).length,
    }]
  })
}

/** Messages that are conversation, not run instructions: the feed's own rule. */
const conversationMessage = { role: { not: 'system' as const } }

export const listSupervisedConversations = async (
  db: SupervisionDb,
  scope: SupervisedScope,
): Promise<{ items: SupervisedConversation[]; truncated: boolean }> => {
  const rooms = await listSupervisedRooms(db, scope)
  if (rooms.length === 0) return { items: [], truncated: false }
  const roomById = new Map(rooms.map((room) => [room.id, room]))
  const threads = await db.thread.findMany({
    where: { ...buildSupervisedConversationThreadWhere(scope), channelId: { in: rooms.map((room) => room.id) } },
    select: { id: true, channelId: true, title: true },
  })
  if (threads.length === 0) return { items: [], truncated: false }
  const latest = await db.message.groupBy({
    by: ['threadId'],
    where: { threadId: { in: threads.map((thread) => thread.id) }, ...conversationMessage },
    _max: { createdAt: true },
  })
  const lastAt = new Map(latest.map((row) => [row.threadId, row._max.createdAt]))
  // A reply whose check failed, with no later check caught up: the reader says so.
  const unchecked = new Set((await db.supervisionCheckFailure.findMany({
    where: { threadId: { in: threads.map((thread) => thread.id) }, resolvedAt: null },
    select: { threadId: true },
    distinct: ['threadId'],
  })).map((row) => row.threadId))
  const readable = threads.flatMap((thread) => {
    const room = roomById.get(thread.channelId)
    const last = lastAt.get(thread.id)
    // A thread with nothing said since its room became readable has nothing to read.
    if (!room || !last || last < room.readableFrom) return []
    return [{
      threadId: thread.id,
      channelId: room.id,
      title: thread.title,
      roomLabel: room.label,
      kind: room.otherPeople > 0 ? 'group' as const : 'agent' as const,
      agents: room.agents,
      readableFrom: room.readableFrom.toISOString(),
      lastMessageAt: last.toISOString(),
      unchecked: unchecked.has(thread.id),
    }]
  }).sort((left, right) => right.lastMessageAt.localeCompare(left.lastMessageAt))
  return {
    items: readable.slice(0, SUPERVISED_CONVERSATION_LIMIT),
    truncated: readable.length > SUPERVISED_CONVERSATION_LIMIT,
  }
}

/**
 * One conversation the supervisors may read, with the moment its room became
 * readable, or null — a thread of another room, another team, a people-only
 * room or a mail thread is not found.
 */
export const findSupervisedConversation = async (
  db: SupervisionDb,
  scope: SupervisedScope,
  threadId: string,
): Promise<{ threadId: string; channelId: string; readableFrom: Date } | null> => {
  const thread = await db.thread.findFirst({
    where: { id: threadId, ...buildSupervisedConversationThreadWhere(scope) },
    select: { id: true, channelId: true, channel: { select: { agentBindings: { select: { createdAt: true } } } } },
  })
  const from = thread?.channel.agentBindings.reduce<Date | null>(
    (earliest, binding) => (!earliest || binding.createdAt < earliest ? binding.createdAt : earliest), null)
  return thread && from ? { threadId: thread.id, channelId: thread.channelId, readableFrom: from } : null
}

/**
 * What agents remembered in the member's readable rooms: the team's own
 * memories (thoughts) learned in one of those rooms since it became readable,
 * every source of which is one of them too. A memory with a source outside
 * them — a room the supervisors cannot read — is left out, never trimmed.
 */
export const listSupervisedMemories = async (
  db: SupervisionDb,
  scope: SupervisedScope,
): Promise<{ items: SupervisedMemory[]; truncated: boolean }> => {
  const rooms = await listSupervisedRooms(db, scope)
  if (rooms.length === 0) return { items: [], truncated: false }
  const roomIds = rooms.map((room) => room.id)
  // A conversation a safeguarding case withholds keeps its memories out too:
  // those learned in it, and — since nothing says where they came from — any
  // of its room's memories that name no conversation.
  const withheld = await db.thread.findMany({
    where: { channelId: { in: roomIds }, NOT: supervisorsMayReadThreadWhere },
    select: { id: true, channelId: true },
  })
  const withheldIn = (roomId: string) => withheld
    .filter((thread) => thread.channelId === roomId).map((thread) => thread.id)
  const rows = await db.thought.findMany({
    where: {
      organizationId: scope.organizationId,
      teamId: scope.teamId,
      deletedAt: null,
      OR: rooms.map((room) => {
        const held = withheldIn(room.id)
        return {
          channelId: room.id,
          createdAt: { gte: room.readableFrom },
          ...(held.length > 0 ? { threadId: { not: null, notIn: held } } : {}),
        }
      }),
      disclosureSources: { every: { sourceChannelId: { in: roomIds } } },
    },
    orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
    take: SUPERVISED_MEMORY_LIMIT + 1,
    select: { id: true, content: true, channelId: true, createdAt: true, ownerType: true, ownerId: true,
      privateToAgentId: true },
  })
  const agentIds = [...new Set(rows.flatMap((row) => {
    const agentId = row.privateToAgentId ?? (row.ownerType === 'agent' ? row.ownerId : null)
    return agentId ? [agentId] : []
  }))]
  const agents = new Map((agentIds.length > 0
    ? await db.agent.findMany({ where: { id: { in: agentIds }, organizationId: scope.organizationId },
      select: { id: true, name: true, agentKind: true } })
    : []).map((agent) => [agent.id, {
    id: agent.id, name: agent.name, personalAssistant: agent.agentKind === 'personal_assistant',
  }]))
  return {
    items: rows.slice(0, SUPERVISED_MEMORY_LIMIT).map((row) => {
      const agentId = row.privateToAgentId ?? (row.ownerType === 'agent' ? row.ownerId : null)
      return {
        id: row.id,
        text: row.content,
        agent: agentId ? agents.get(agentId) ?? null : null,
        channelId: row.channelId!,
        createdAt: row.createdAt.toISOString(),
        source: 'nessie' as const,
      }
    }),
    truncated: rows.length > SUPERVISED_MEMORY_LIMIT,
  }
}
