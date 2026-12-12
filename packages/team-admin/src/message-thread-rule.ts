import type { Prisma, PrismaClient } from '@prisma/client'
import type { MessageThreadAdmission } from '@nessie/retrieval'
import type { AuthorizedActionContext } from '@nessie/schemas'

import { filterReadableCommunicationAgents } from './agent-communication-access.js'
import { buildAccessibleChannelWhere, buildReadableMailboxWhere } from './agent-record.js'

/**
 * Which conversation threads a message read may return: the one rule that
 * `message_history`, `GET /api/v1/messaging/search`, the in-channel search and the agent
 * searches (`message_search`, `team_search`, `authored_message_search`) all
 * ask (docs/standards/agent-communications.md, "What agents can do").
 *
 * A room is not enough. One room holds the room's own threads beside a
 * private agent's trigger thread, a person's conversation with another agent,
 * or a mailbox's mail conversations, and each is read by its own rule.
 *
 * The rule resolves to a `MessageThreadAdmission`: the rooms, whether a room's
 * own threads (no agent) count, the agents whose conversations count, and the
 * mailboxes whose mail conversations count. A Prisma reader applies it with
 * `messageThreadAdmissionWhere`; the shared message search
 * (`createMessageSearchGenerator`, `@nessie/retrieval`) applies the same sets
 * inside every candidate query, before ordering and the limit, so a hidden
 * thread never takes a slot.
 */

export type MessageThreadReader =
  /**
   * A person: the API's own reader, or a run a person is behind (a live
   * requester, or the Personal Assistant acting for its owner).
   */
  | {
    kind: 'person'
    /** The person, in the selected team: asks whether they can read each thread's agent. */
    actor: AuthorizedActionContext
    userId: string
    organizationId: string
    /** The selected team, or the run's team: a thread follows its room into that team. */
    teamId: string
    /** The caller's own room confinement (a search's reach, a run's page reach), if it has one. */
    reach?: readonly string[]
    /** The agent whose run reads: a room's own thread is read through it, as `message_history` does. */
    runAgentId?: string
  }
  /**
   * A run with nobody behind it (a team-wide schedule, an event trigger,
   * ticket work). It acts as the agent, inside the rooms its page reach holds.
   */
  | { kind: 'agent'; agentId: string; reach: readonly string[] }

export const NO_MESSAGE_THREADS: MessageThreadAdmission = Object.freeze({
  channelIds: [], roomThreads: false, agentIds: [], mailboxIds: [],
})

/**
 * The rule for one reader.
 *
 * A person reads a thread as the API's own conversation reads do
 * (`buildViewerThreadWhere`: their room reach in the team, a mailbox's reader
 * rule over a mail room and a mail conversation, no deleted room or dashboard
 * chat) when they can also read its agent (`canReadCommunicationAgent`; the
 * run's own agent for a room's own thread). So a private agent's thread stays
 * its owner's even in a public room.
 *
 * An agent reads only in the rooms its reach holds, and there only the room's
 * own threads and its own conversations: one with another agent is that
 * agent's and its person's, and nothing in the access model lets one agent
 * read another's. A deleted room, a dashboard chat and a mail conversation
 * open only through person-shaped access, so they are refused too.
 *
 * `within` names what the read is about to ask for (one thread, one room). It
 * bounds the work, never the answer: an admission resolved within it admits
 * nothing outside it.
 */
export const resolveMessageThreadAdmission = async (
  prisma: PrismaClient,
  reader: MessageThreadReader,
  options: { within?: Prisma.ThreadWhereInput } = {},
): Promise<MessageThreadAdmission> => {
  const within = options.within ? [options.within] : []
  if (reader.kind === 'agent') {
    const rooms = await prisma.channel.findMany({
      where: { id: { in: [...reader.reach] }, AND: [
        { deletedAt: null, dashboardId: null }, ...within.map((thread) => ({ threads: { some: thread } })),
      ] },
      select: { id: true },
    })
    return rooms.length === 0 ? NO_MESSAGE_THREADS : {
      channelIds: rooms.map((room) => room.id), roomThreads: true, agentIds: [reader.agentId], mailboxIds: [],
    }
  }

  const scope = { organizationId: reader.organizationId, teamId: reader.teamId, userId: reader.userId }
  const rooms = await prisma.channel.findMany({
    where: {
      ...(reader.reach ? { id: { in: [...reader.reach] } } : {}),
      AND: [buildAccessibleChannelWhere(scope), ...within.map((thread) => ({ threads: { some: thread } }))],
    },
    select: { id: true },
  })
  if (rooms.length === 0) return NO_MESSAGE_THREADS
  const channelIds = rooms.map((room) => room.id)
  const [mailboxes, conversationAgents] = await Promise.all([
    prisma.agentMailbox.findMany({ where: buildReadableMailboxWhere(scope), select: { id: true } }),
    prisma.thread.groupBy({
      by: ['agentId'],
      where: { channelId: { in: channelIds }, agentId: { not: null }, AND: within },
    }),
  ])
  const candidates = conversationAgents.flatMap((group) => group.agentId ? [group.agentId] : [])
  const readable = new Set(await filterReadableCommunicationAgents(prisma, reader.actor,
    [...new Set([...candidates, ...(reader.runAgentId ? [reader.runAgentId] : [])])]))
  return {
    channelIds,
    roomThreads: reader.runAgentId ? readable.has(reader.runAgentId) : true,
    agentIds: candidates.filter((agentId) => readable.has(agentId)),
    mailboxIds: mailboxes.map((mailbox) => mailbox.id),
  }
}

/**
 * An integrated chat (a dashboard's room) is not read through this rule: its
 * owning resource's live access resolver (`canReadDashboardConversation`)
 * decides the room, and every conversation in it, as the chat itself shows
 * them. Only a caller that has asked that resolver for this room admits it
 * this way, and only from inside the chat; every other read leaves it out.
 */
export const integratedChatAdmission = async (
  prisma: PrismaClient, channelId: string,
): Promise<MessageThreadAdmission> => {
  const room = await prisma.channel.findFirst({
    where: { id: channelId, deletedAt: null, dashboardId: { not: null } }, select: { id: true },
  })
  if (!room) return NO_MESSAGE_THREADS
  const agents = await prisma.thread.groupBy({ by: ['agentId'], where: { channelId, agentId: { not: null } } })
  return {
    channelIds: [channelId], roomThreads: true, mailboxIds: [],
    agentIds: agents.flatMap((group) => group.agentId ? [group.agentId] : []),
  }
}

/** The admission as a thread predicate, for a reader that asks Prisma. */
export const messageThreadAdmissionWhere = (admission: MessageThreadAdmission): Prisma.ThreadWhereInput => ({
  AND: [
    { channelId: { in: [...admission.channelIds] } },
    { OR: [
      ...(admission.roomThreads ? [{ agentId: null }] : []),
      { agentId: { in: [...admission.agentIds] } },
    ] },
    { OR: [
      { emailConversation: { is: null } },
      { emailConversation: { is: { mailboxId: { in: [...admission.mailboxIds] } } } },
    ] },
  ],
})
