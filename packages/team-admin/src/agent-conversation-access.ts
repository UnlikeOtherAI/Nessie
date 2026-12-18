import { Prisma, type PrismaClient } from '@prisma/client'
import type { GuestReach } from '@nessie/db'
import { buildAccessibleThreadWhere } from './agent-record.js'

/** Both base and transaction clients enforce the same conversation predicates. */
export type PrismaLike = PrismaClient | Prisma.TransactionClient

/**
 * How many of a viewer's candidate threads one list read considers.
 *
 * The page is ordered by *activity*, which is `MAX(messages.created_at)` per
 * thread and therefore not a column any index can sort, so the newest threads
 * by `updated_at` are the candidates and their activity orders them. The
 * cap keeps that honest: one agent's conversations visible to one person is a
 * list of tens, and a deployment that ever exceeds it wants a materialised
 * activity column, not a bigger fetch.
 */
export const AGENT_CONVERSATION_CANDIDATE_LIMIT = 1000

/** A thread follows its room into the selected team's current viewer access. */
export const buildViewerThreadWhere = (
  userId: string,
  organizationId: string,
  /** The selected team: a thread follows its room into that room's team. */
  teamId: string,
  readableMailboxIds?: readonly string[],
  /** A project guest's projects, which replace the team (`ChannelReachScope.reach`). */
  reach?: GuestReach,
): Prisma.ThreadWhereInput => buildAccessibleThreadWhere({ organizationId, teamId, userId, readableMailboxIds,
  ...(reach ? { reach } : {}) })

/**
 * The threads that belong in agent X's list for viewer V.
 *
 * Participation arms, stated once here and nowhere else:
 * - the thread is a conversation *with* X (`agent_id = X`), or
 * - it is the General thread of a room X is bound to — which is what makes the
 *   rooms an agent works in appear as the conversations they are. The
 *   `principalUserId` clause keeps the Personal Assistant's shared-room
 *   presence for one person out of another person's list; or
 * - X sent an explicitly recorded update into the conversation.
 * Delegation-only execution containers belong to the communication projection.
 */
export const buildAgentConversationWhere = (input: AgentConversationViewer): Prisma.ThreadWhereInput => ({
  ...buildViewerThreadWhere(input.userId, input.organizationId, input.teamId),
  OR: buildAgentConversationArms(input),
})

type AgentConversationViewer = {
  agentId: string
  organizationId: string
  teamId: string
  userId: string
}

/**
 * The participation arms of `buildAgentConversationWhere`, for a reader that
 * must walk each arm on its own index (`selectAgentConversationPage`): the
 * union of the arms under the viewer predicate is exactly that predicate.
 */
export const buildAgentConversationArms = (input: AgentConversationViewer): Prisma.ThreadWhereInput[] => [
    { agentId: input.agentId },
    {
      agentId: null,
      NOT: {
        runs: { some: { delegationInvocationId: { not: null } }, none: { delegationInvocationId: null } },
      },
      channel: {
        agentBindings: {
          some: {
            agentId: input.agentId,
            OR: [{ principalUserId: null }, { principalUserId: input.userId }],
          },
        },
      },
    },
    { messages: { some: {
      agentId: input.agentId, role: 'assistant', deletedAt: null,
      metadata: { path: ['agentConversationDelivery'], not: Prisma.AnyNull },
    } } },
]
