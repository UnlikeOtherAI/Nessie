import type { Prisma } from '@prisma/client'

import type { BuiltinToolRuntimeContext } from '../tool-types.js'
import { buildViewerThreadWhere, canReadCommunicationAgent } from '@nessie/team-admin'
import { resolveAccessibleChannelIds, resolveActingMember, resolveEffectiveUserId, type ActingMember } from './access.js'

/**
 * Which threads `message_history` may read, decided once for both of its
 * reads: an exact `threadId` and a page of a room. The page read used to take
 * every thread of a reachable room, so it returned what the thread read
 * refused (another agent's conversation, a private agent's thread, a mail
 * conversation, a deleted room, a dashboard chat). Both now ask this module.
 */

/** Who the run reads as, resolved once per call. */
export type HistoryReader =
  /** A person is live, or the Personal Assistant acts for its owner. */
  | { kind: 'person'; member: ActingMember }
  /** Nobody is behind the run, so it acts as the agent, inside its page reach. */
  | { kind: 'agent'; reach: readonly string[] }

export const resolveHistoryReader = async (
  context: BuiltinToolRuntimeContext,
  /** The agent's page reach, when the caller already holds it. */
  reach?: readonly string[],
): Promise<HistoryReader> => resolveEffectiveUserId(context)
  ? { kind: 'person', member: await resolveActingMember(context) }
  : { kind: 'agent', reach: reach ?? await resolveAccessibleChannelIds(context) }

const THREAD_SELECT = {
  id: true, channelId: true, agentId: true, agent: { select: { visibility: true } },
} as const

export type ReadableThread = Prisma.ThreadGetPayload<{ select: typeof THREAD_SELECT }>

/**
 * The structural half of the rule.
 *
 * A person reads a thread as the API's own conversation reads do
 * (`buildViewerThreadWhere`): their room reach in the run's team, with a
 * mailbox's reader rule over a mail conversation and no deleted room or
 * dashboard chat.
 *
 * A run with nobody behind it (a team-wide schedule, an event trigger, ticket
 * work) has no person whose visibility could be asked. It reads only in the
 * rooms its channel-page reach holds (`resolveAccessibleChannelIds`: bound, in
 * the run's team, no Clients activity room), and there only the room's own
 * threads and its own conversations: one with another agent is that agent's
 * and its person's, and nothing in the access model lets one agent read
 * another's. A deleted room, a dashboard chat and a mail conversation open
 * only through person-shaped access (the dashboard's, the mailbox's reader
 * rule), so they are refused too.
 */
const readableThreadWhere = (
  context: BuiltinToolRuntimeContext, reader: HistoryReader,
): Prisma.ThreadWhereInput => reader.kind === 'person'
  ? buildViewerThreadWhere(reader.member.userId, reader.member.organizationId, reader.member.teamId)
  : { AND: [
    { channelId: { in: [...reader.reach] } },
    { OR: [{ agentId: null }, { agentId: context.agentId }] },
    { emailConversation: { is: null } },
    { channel: { deletedAt: null, dashboardId: null } },
  ] }

/**
 * The threads matching `where` that the reader may read. A person also passes
 * the communication-agent rule for each thread's agent (the run's own for a
 * room's own thread), so a private agent's conversation stays its owner's even
 * in a public room. It is asked once per agent, never once per thread.
 */
export const readableThreads = async (
  context: BuiltinToolRuntimeContext,
  reader: HistoryReader,
  where: Prisma.ThreadWhereInput,
): Promise<ReadableThread[]> => {
  const threads = await context.prisma.thread.findMany({
    where: { AND: [where, readableThreadWhere(context, reader)] },
    select: THREAD_SELECT,
  })
  if (reader.kind === 'agent') return threads
  const verdicts = new Map<string, boolean>()
  for (const agentId of new Set(threads.map((thread) => thread.agentId ?? context.agentId))) {
    verdicts.set(agentId, await canReadCommunicationAgent(context.prisma, reader.member.actorContext, agentId))
  }
  return threads.filter((thread) => verdicts.get(thread.agentId ?? context.agentId) === true)
}

/**
 * The private agents among these threads. Reading one's conversation stamps
 * `agent:<id>`, which names only its owner, so the answer stays theirs.
 */
export const privateAgentIdsOf = (threads: readonly ReadableThread[]): string[] => [...new Set(threads.flatMap(
  (thread) => thread.agentId && thread.agent?.visibility === 'private' ? [thread.agentId] : [],
))]
