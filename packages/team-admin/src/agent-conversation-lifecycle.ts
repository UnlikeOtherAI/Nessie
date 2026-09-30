import type { Prisma, PrismaClient } from '@prisma/client'
import { isAgentVisibleToUser } from './access-checks.js'
import { buildAccessibleChannelWhere } from './agent-record.js'
import { loadLastMessageAtByChannel } from './channel-records.js'
import { boundTypedConversationTitle, deriveConversationTitle } from './conversation-title.js'
import { canModifyChannel } from './resource-authority.js'
import { AGENT_CONVERSATION_CANDIDATE_LIMIT, DEFAULT_CONVERSATION_TITLE,
  buildViewerThreadWhere } from './agent-conversation-access.js'

type PrismaLike = PrismaClient | Prisma.TransactionClient

export type StartAgentConversationOutcome =
  | { kind: 'created'; thread: { id: string; channelId: string; title: string } }
  /**
   * The unnamed conversation this person already has here, still empty. A
   * bare start is answered with it instead of stacking a second empty thread,
   * and the caller says so rather than going quiet: the reader lands in it,
   * its row blinks and a notice explains (`useAgentConversationStart`). The
   * list shows an empty conversation only to the person standing in it, so
   * that row is on screen by the time it blinks.
   */
  | { kind: 'reused'; thread: { id: string; channelId: string; title: string } }
  | { kind: 'agent_not_found' }
  /** No channel the caller may post in has this agent. An answer, not a fallback. */
  | { kind: 'no_room' }
  /** The named channel: not visible, archived, or the agent is not bound to it. */
  | { kind: 'channel_not_allowed' }

/** A room the caller can see, can still post in, and that this agent works in. */
const roomWhere = async (input: {
  agentId: string
  organizationId: string
  userId: string
}): Promise<Prisma.ChannelWhereInput> => ({
  ...await buildAccessibleChannelWhere({
    organizationId: input.organizationId,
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

const resolveNamedRoom = async (
  prisma: PrismaLike,
  input: {
    agentId: string
    channelId: string
    organizationId: string
    startedByUserId: string
  },
): Promise<string | null> => {
  const channel = await prisma.channel.findFirst({
    where: {
      id: input.channelId,
      ...await roomWhere({
        agentId: input.agentId,
        organizationId: input.organizationId,
        userId: input.startedByUserId,
      }),
    },
    select: { id: true },
  })
  return channel?.id ?? null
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
const resolveCallerHomeDm = async (
  prisma: PrismaLike,
  input: { agentId: string; organizationId: string; startedByUserId: string },
): Promise<string | null> => {
  const dm = await prisma.channel.findFirst({
    where: {
      AND: [
        await roomWhere({
          agentId: input.agentId,
          organizationId: input.organizationId,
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
  input: { agentId: string; organizationId: string; userId: string },
): Promise<boolean> =>
  (await isAgentVisibleToUser(prisma, input.userId, input.organizationId, input.agentId))
  || (await resolveCallerHomeDm(prisma, {
    agentId: input.agentId,
    organizationId: input.organizationId,
    startedByUserId: input.userId,
  })) !== null

/**
 * Where a conversation goes when the caller named no room, in order: their own
 * DM with this agent, else the room they may post in that has been active most
 * recently.
 */
const resolveDefaultRoom = async (
  prisma: PrismaLike,
  input: { agentId: string; organizationId: string; startedByUserId: string },
): Promise<string | null> => {
  const dm = await resolveCallerHomeDm(prisma, input)
  if (dm) return dm

  const candidates = await prisma.channel.findMany({
    where: await roomWhere({
      agentId: input.agentId,
      organizationId: input.organizationId,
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

/**
 * Open a conversation with an agent.
 *
 * Writes the `Thread` and nothing else — no message, no run, no channel, no
 * binding. `no_room` is the honest answer to "this agent is nowhere you can
 * talk to it"; creating a room to make the call succeed would be placement,
 * which is owner-gated and is a different decision entirely.
 *
 * A bare start — no opener, no title — returns `reused` when this person's
 * previous one here is still empty, so a room can never fill with rows nobody
 * has said anything in. See the condition below for why an opener or a name
 * always opens its own.
 *
 * Takes a transaction client as readily as the base one, because a caller that
 * writes the opener and claims the run in one transaction must be able to put
 * the thread inside it too — otherwise a failure there leaves an orphan
 * conversation behind (`agent_conversation_start`, worker).
 */
export const startAgentConversation = async (
  prisma: PrismaLike,
  input: {
    agentId: string
    channelId?: string | undefined
    /**
     * Used only to derive a title when none was given; never written as a
     * message. The design doc leaves it off this signature, but the title rule
     * lives here and both doors would otherwise re-implement it.
     */
    message?: string | undefined
    organizationId: string
    startedByUserId: string
    title?: string | undefined
  },
): Promise<StartAgentConversationOutcome> => {
  const agent = await prisma.agent.findFirst({
    where: {
      id: input.agentId,
      OR: [{ organizationId: input.organizationId }, { organizationId: null }],
    },
    select: { id: true },
  })
  if (!agent) return { kind: 'agent_not_found' }

  const channelId = input.channelId
    ? await resolveNamedRoom(prisma, { ...input, channelId: input.channelId })
    : await resolveDefaultRoom(prisma, input)
  if (!channelId) {
    // A POST must never confirm what a GET would 404. The tenant lookup above
    // is not visibility: for an agent this person cannot see, `no_room` and
    // `channel_not_allowed` both say "that agent exists", which is exactly the
    // thing `listAgentConversationsForUser` refuses to say. Visible is the
    // list's own question, so a person with a DM with the assistant keeps the
    // room-shaped answer for a room-shaped mistake.
    const visible = await isAgentVisibleForConversations(prisma, {
      agentId: input.agentId,
      organizationId: input.organizationId,
      userId: input.startedByUserId,
    })
    if (!visible) return { kind: 'agent_not_found' }
    return input.channelId ? { kind: 'channel_not_allowed' } : { kind: 'no_room' }
  }

  // `null`, never the sentinel: an unnamed conversation is one the first
  // message may still name, and a person who typed "New conversation" is not.
  const title = deriveConversationTitle({ message: input.message, title: input.title })

  // One empty conversation at a time. A start that brings neither an opener nor
  // a name is the "New conversation" button and nothing else — and pressing it
  // while a conversation this person opened here is *still* empty asks for the
  // conversation they already have, not a second empty thread beside the
  // first. `messages: { none: {} }` is the same structural fact the list leaves
  // a conversation out by (`lastActivityAt`, `MAX(messages.created_at)`), so
  // the button and the list can never disagree about which are empty.
  //
  // A start that carries a job (`agent_conversation_start`, worker) or a typed
  // title never reuses anything: the opener belongs in its own context, and a
  // name is a decision this would quietly drop.
  if (!input.message && title === null) {
    const empty = await prisma.thread.findFirst({
      where: {
        agentId: input.agentId,
        channelId,
        messages: { none: {} },
        startedByUserId: input.startedByUserId,
        title: null,
      },
      orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
      select: { id: true, channelId: true },
    })
    if (empty) return { kind: 'reused', thread: { ...empty, title: DEFAULT_CONVERSATION_TITLE } }
  }

  const thread = await prisma.thread.create({
    data: {
      agentId: input.agentId,
      channelId,
      startedByUserId: input.startedByUserId,
      title,
    },
    select: { id: true, channelId: true },
  })
  // The outcome carries the *displayed* name, the same projection the record
  // makes, so a caller announcing what it just opened need not know the marker.
  return { kind: 'created', thread: { ...thread, title: title ?? DEFAULT_CONVERSATION_TITLE } }
}

export type RenameThreadOutcome =
  | { kind: 'renamed'; threadId: string }
  | { kind: 'not_found' }
  | { kind: 'forbidden' }
  /** The room's own thread carries the room's name; there is nothing to rename. */
  | { kind: 'title_fixed' }

/**
 * Rename a conversation.
 *
 * Whoever started it, or anyone who can manage the room it lives in. A General
 * thread is refused in words rather than silently ignored: its name is the
 * channel's, and renaming a channel is a different door with a different
 * authority (`updateChannel`).
 */
export const renameThreadForUser = async (
  prisma: PrismaClient,
  input: {
    organizationId: string
    threadId: string
    title: string
    userId: string
    /** See `ChannelModifier.isOrganizationAdmin`. */
    isOrganizationAdmin?: boolean
  },
): Promise<RenameThreadOutcome> => {
  const thread = await prisma.thread.findFirst({
    where: {
      id: input.threadId,
      ...await buildViewerThreadWhere(input.userId, input.organizationId),
    },
    select: { id: true, agentId: true, channelId: true, startedByUserId: true },
  })
  if (!thread) return { kind: 'not_found' }
  if (thread.agentId === null) return { kind: 'title_fixed' }

  if (thread.startedByUserId !== input.userId) {
    const manage = await canModifyChannel(prisma, {
      channelId: thread.channelId,
      isOrganizationAdmin: input.isOrganizationAdmin,
      organizationId: input.organizationId,
      userId: input.userId,
    })
    if (!manage) return { kind: 'forbidden' }
  }

  await prisma.thread.update({
    where: { id: thread.id },
    data: { title: boundTypedConversationTitle(input.title.trim()) },
  })
  return { kind: 'renamed', threadId: thread.id }
}
