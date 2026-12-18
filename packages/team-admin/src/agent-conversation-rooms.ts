import { Prisma } from '@prisma/client'
import type { AuthorizedActionContext, UoaSessionIdentity } from '@nessie/schemas'
import { liveEntitlementsMatchReader, resolveAgentReadEntitlements, type LiveEntitlements } from '@nessie/runtime'
import { canReadOrdinaryConversationAgent } from './agent-conversation-agent-access.js'
import { AGENT_CONVERSATION_CANDIDATE_LIMIT, type PrismaLike } from './agent-conversation-access.js'
import { lockLiveAgent } from './agent-source-transaction.js'
import { buildAccessibleChannelWhere } from './agent-record.js'
import { loadLastMessageAtByChannel } from './channel-records.js'

const roomWhere = (input: {
  agentId: string
  organizationId: string
  teamId: string
  userId: string
}): Prisma.ChannelWhereInput => ({
  ...buildAccessibleChannelWhere({
    organizationId: input.organizationId,
    teamId: input.teamId,
    userId: input.userId,
  }),
  archivedAt: null,
  // A system channel is admitted only for its own agent, which this clause
  // already says: `bindAgentToChannel` refuses every system channel, so the
  // only agent bound to one is the agent it was provisioned for.
  agentBindings: {
    some: {
      agentId: input.agentId,
      OR: [{ principalUserId: null }, { principalUserId: input.userId }],
    },
  },
})

export const resolveNamedRoom = async (
  prisma: PrismaLike,
  input: {
    agentId: string
    channelId: string
    organizationId: string
    startedByUserId: string
    teamId: string
  },
): Promise<string | null> => {
  const channel = await prisma.channel.findFirst({
    where: {
      id: input.channelId,
      ...roomWhere({
        agentId: input.agentId,
        organizationId: input.organizationId,
        teamId: input.teamId,
        userId: input.startedByUserId,
      }),
    },
    select: { id: true },
  })
  return channel?.id ?? null
}

/**
 * Complete the reservation in the same transaction as the human message and
 * its wake. prepareChannelMessageInsert already holds the channel FOR SHARE.
 * Hold the binding and membership, then evaluate the same room predicate as
 * the reservation. A public channel may legitimately have no membership.
 */
export const recordConversationOpener = async (
  tx: Prisma.TransactionClient,
  input: {
    agentId: string; channelId: string; startedByUserId: string; teamId: string; organizationId: string
    threadId: string; messageId: string; clientMessageId?: string | undefined
  },
): Promise<boolean> => {
  if (!await lockLiveAgent(tx, input.agentId)) return false
  const bindings = await tx.$queryRaw<{ id: string }[]>`
    SELECT id FROM agent_bindings WHERE agent_id = ${input.agentId}::uuid AND channel_id = ${input.channelId}::uuid
      AND (principal_user_id IS NULL OR principal_user_id = ${input.startedByUserId}::uuid)
    ORDER BY id FOR SHARE`
  if (!bindings.length) return false
  await tx.$queryRaw`SELECT id FROM channel_members WHERE channel_id = ${input.channelId}::uuid
    AND user_id = ${input.startedByUserId}::uuid FOR SHARE`
  const [thread] = await tx.$queryRaw<{ id: string }[]>`
    SELECT id FROM threads WHERE id = ${input.threadId}::uuid AND channel_id = ${input.channelId}::uuid
    AND agent_id = ${input.agentId}::uuid AND started_by_user_id = ${input.startedByUserId}::uuid FOR SHARE`
  if (!thread || !await resolveNamedRoom(tx, input)) return false
  if (!input.clientMessageId) return true
  const recorded = await tx.agentConversationStartReceipt.updateMany({
    where: { threadId: input.threadId, agentId: input.agentId, channelId: input.channelId,
      userId: input.startedByUserId, teamId: input.teamId, clientMessageId: input.clientMessageId, messageId: null },
    data: { messageId: input.messageId },
  })
  return recorded.count === 1
}

/**
 * The caller's own DM with this agent, whatever `dmKey` shape provisioned it
 * (`pa:`, `gagent:`, `agent:`, `extagent:`, the shared-agent key).
 *
 * Keying on the *bindings* rather than on the key's spelling keeps this one
 * rule instead of five: a DM the caller belongs to whose only bound agent is
 * this one is the conversation they already have. It is also the second half of
 * "can this person see this agent at all" — `buildVisibleAgentWhere` does not
 * admit a system-managed agent, and a person's Personal Assistant is one.
 */
export const resolveCallerHomeDm = async (
  prisma: PrismaLike,
  input: { agentId: string; organizationId: string; startedByUserId: string; teamId: string },
): Promise<string | null> => {
  const dm = await prisma.channel.findFirst({
    where: {
      AND: [
        roomWhere({
          agentId: input.agentId,
          organizationId: input.organizationId,
          teamId: input.teamId,
          userId: input.startedByUserId,
        }),
        { agentBindings: { every: { agentId: input.agentId } } },
      ],
      type: 'dm',
      members: { some: { userId: input.startedByUserId } },
    },
    orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
    select: { id: true },
  })
  return dm?.id ?? null
}

/**
 * Whether a conversation door may confirm this agent exists to this person:
 * the agent list's own predicate, or the caller's home DM with it. The list
 * and the start door ask this one question, so a GET and a POST can never
 * disagree about an agent — and the Personal Assistant, which the predicate
 * alone refuses, is found in its own DM before anything has been said there.
 */
export const isAgentVisibleForConversations = async (
  prisma: PrismaLike,
  input: { agentId: string; organizationId: string; teamId: string; userId: string;
    sourceActor?: AuthorizedActionContext; liveEntitlements?: LiveEntitlements; uoaIdentity?: UoaSessionIdentity },
): Promise<boolean> => {
  const liveEntitlements = input.liveEntitlements ?? await resolveAgentReadEntitlements(prisma, input)
  if (!liveEntitlementsMatchReader(liveEntitlements, input.organizationId, input.userId, input.teamId)) return false
  if (await canReadOrdinaryConversationAgent(prisma, { ...input, liveEntitlements })) return true
  const systemAgent = await prisma.agent.findFirst({
    where: { id: input.agentId, systemManaged: true, deletedAt: null,
      OR: [{ organizationId: input.organizationId }, { organizationId: null }] },
    select: { id: true },
  })
  if (!systemAgent) return false
  return await resolveCallerHomeDm(prisma, {
    agentId: input.agentId, organizationId: input.organizationId,
    startedByUserId: input.userId, teamId: input.teamId,
  }) !== null
}

/**
 * Where a conversation goes when the caller named no room, in order: their own
 * DM with this agent, else the room they may post in that has been active most
 * recently.
 */
export const resolveDefaultRoom = async (
  prisma: PrismaLike,
  input: { agentId: string; organizationId: string; startedByUserId: string; teamId: string },
): Promise<string | null> => {
  const dm = await resolveCallerHomeDm(prisma, input)
  if (dm) return dm

  const candidates = await prisma.channel.findMany({
    where: roomWhere({
      agentId: input.agentId,
      organizationId: input.organizationId,
      teamId: input.teamId,
      userId: input.startedByUserId,
    }),
    orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
    take: AGENT_CONVERSATION_CANDIDATE_LIMIT,
    select: { createdAt: true, id: true },
  })
  if (candidates.length === 0) return null

  // One grouped query for the whole candidate set. Selecting each candidate's
  // threads to score them instead would fetch a set bounded by nothing — every
  // thread of up to `AGENT_CONVERSATION_CANDIDATE_LIMIT` rooms, and a busy room
  // now holds one thread per conversation ever opened in it.
  const lastActivity = await loadLastMessageAtByChannel(
    prisma,
    candidates.map((channel) => channel.id),
  )
  // ISO-8601 strings compare lexicographically in instant order, which is why
  // `loadLastMessageAtByChannel` can hand them straight to a sort. A room
  // nobody has said anything in yet has no instant at all and sorts last; ties
  // (including a set of silent rooms) fall back to the newest room.
  const scored = [...candidates].sort((left, right) => {
    const byActivity = (lastActivity.get(right.id) ?? '').localeCompare(
      lastActivity.get(left.id) ?? '',
    )
    if (byActivity !== 0) return byActivity
    return (
      right.createdAt.getTime() - left.createdAt.getTime()
      || right.id.localeCompare(left.id)
    )
  })
  return scored[0]?.id ?? null
}
