import { createHash } from 'node:crypto'
import { stableStringify } from '@nessie/db'
import type { AuthorizedActionContext } from '@nessie/schemas'
import type { PrismaClient } from '@prisma/client'
import { buildViewerThreadWhere, type PrismaLike } from './agent-conversation-access.js'
import { DEFAULT_CONVERSATION_TITLE } from './agent-conversation-records.js'
import { isAgentVisibleForConversations, resolveDefaultRoom, resolveNamedRoom } from './agent-conversation-rooms.js'
import { notWorkspaceThreadWhere, reportedIntoThreadWhere } from './agent-reported-conversation.js'
import { readAdmittedInBatches } from './feed-visible-message.js'
import { canModifyChannel } from './resource-authority.js'
import { boundTypedConversationTitle, deriveConversationTitle } from './conversation-title.js'

/** New conversation looks for one empty chat: small batches first, then stops. */
const REUSE_BATCHES = [10, 100, 1000] as const

export type StartAgentConversationOutcome =
  | { kind: 'created'; thread: { id: string; channelId: string; title: string } }
  /** The caller must still post the keyed message. Its first attempt may have stopped here. */
  | { kind: 'replayed'; thread: { id: string; channelId: string; title: string } }
  | { kind: 'client_message_id_reused' }
  | { kind: 'thread_not_found' }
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

type StartAgentConversationInput = {
  agentId: string
  sourceActor?: AuthorizedActionContext
  channelId?: string | undefined
  /** Used for naming and identifying the opener. The caller writes the actual message. */
  message?: string | undefined
  /** The person's send key. The machine tool owns its own transaction and receipt. */
  clientMessageId?: string | undefined
  organizationId: string
  startedByUserId: string
  teamId: string
  title?: string | undefined
}

const openingRequest = (input: StartAgentConversationInput) => {
  if (!input.message || !input.clientMessageId) return null
  return {
    // PostgreSQL UUIDs compare case-insensitively. The opaque send key does not.
    key: {
      userId: input.startedByUserId.toLowerCase(),
      teamId: input.teamId.toLowerCase(),
      agentId: input.agentId.toLowerCase(),
      clientMessageId: input.clientMessageId,
    },
    // Omitting a room is distinct from naming the room the server would choose.
    inputHash: createHash('sha256').update(stableStringify({
      channelId: input.channelId?.toLowerCase() ?? null, title: input.title?.trim() || null, message: input.message,
    })).digest('hex'),
  }
}

/** Commit a keyed opener's thread and receipt together. The caller then posts the message. */
export const startAgentConversation = async (
  prisma: PrismaLike,
  input: StartAgentConversationInput,
): Promise<StartAgentConversationOutcome> => {
  const opener = openingRequest(input)
  return opener && '$transaction' in prisma
    ? prisma.$transaction(tx => openConversation(tx, input, opener))
    : openConversation(prisma, input, opener)
}

const openConversation = async (
  prisma: PrismaLike,
  input: StartAgentConversationInput,
  opener: ReturnType<typeof openingRequest>,
): Promise<StartAgentConversationOutcome> => {
  if (opener) {
    // Serialize across replicas before checking current access and choosing a room.
    const lock = `agent-conversation-start:${stableStringify(opener.key)}`
    await prisma.$executeRaw`SELECT pg_advisory_xact_lock(hashtextextended(${lock}, 0))`
  }

  const agent = await prisma.agent.findFirst({
    where: {
      id: input.agentId,
      OR: [{ organizationId: input.organizationId }, { organizationId: null }],
    },
    select: { id: true },
  })
  if (!agent) return { kind: 'agent_not_found' }
  if (!await isAgentVisibleForConversations(prisma, {
    agentId: input.agentId, sourceActor: input.sourceActor,
    organizationId: input.organizationId, teamId: input.teamId, userId: input.startedByUserId,
  })) return { kind: 'agent_not_found' }

  // A retry must never resolve today's default, even when the original room is gone.
  if (opener) {
    const { key, inputHash } = opener
    const receipt = await prisma.agentConversationStartReceipt.findUnique({
      where: { userId_teamId_agentId_clientMessageId: key },
      select: { channelId: true, threadId: true, inputHash: true },
    })
    if (receipt) {
      if (!receipt.threadId || !await resolveNamedRoom(prisma, { ...input, channelId: receipt.channelId })) {
        return { kind: 'thread_not_found' }
      }
      const thread = await prisma.thread.findFirst({
        where: {
          id: receipt.threadId, channelId: receipt.channelId, agentId: key.agentId, startedByUserId: key.userId,
          ...buildViewerThreadWhere(key.userId, input.organizationId, key.teamId),
        },
        select: { id: true, channelId: true, title: true },
      })
      if (!thread) return { kind: 'thread_not_found' }
      if (receipt.inputHash !== inputHash) return { kind: 'client_message_id_reused' }
      return { kind: 'replayed', thread: { ...thread, title: thread.title ?? DEFAULT_CONVERSATION_TITLE } }
    }
  }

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
    return input.channelId ? { kind: 'channel_not_allowed' } : { kind: 'no_room' }
  }

  // `null`, never the sentinel: an unnamed conversation is one the first
  // message may still name, and a person who typed "New conversation" is not.
  const title = deriveConversationTitle({ message: input.message, title: input.title })

  // One empty conversation at a time. A start that brings neither an opener nor
  // a name is the "New conversation" button and nothing else — and pressing it
  // while a conversation this person opened here is *still* empty asks for the
  // conversation they already have, not a second empty thread beside the
  // first. Empty means nothing anybody can see was said in it
  // (the feed-visible rule, on its partial index): the rule the list leaves a
  // conversation out by, so a thread holding only hidden rows (a kickoff, a
  // tombstone) is empty to both, and the button and the list never disagree.
  //
  // A conversation something reports into is never handed back, even before
  // its source has spoken: it is that source's, and its first report would land
  // in what the person meant as a fresh chat. A workspace is never one either.
  //
  // A start that carries a job (`agent_conversation_start`, worker) or a typed
  // title never reuses anything: the opener belongs in its own context, and a
  // name is a decision this would quietly drop.
  if (!input.message && title === null) {
    const [empty] = await readAdmittedInBatches<{ id: string; channelId: string; createdAt: Date }>(prisma, {
      read: (after, take) => prisma.thread.findMany({
        where: {
          agentId: input.agentId,
          channelId,
          startedByUserId: input.startedByUserId,
          title: null,
          // A keyed send may still be between its reservation and its first message.
          conversationStartReceipt: null,
          AND: [notWorkspaceThreadWhere, { NOT: reportedIntoThreadWhere() },
            ...(after ? [{ OR: [{ createdAt: { lt: after.createdAt } },
              { createdAt: after.createdAt, id: { lt: after.id } }] }] : [])],
        },
        orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
        take,
        select: { id: true, channelId: true, createdAt: true },
      }),
      admit: (_row, spoken) => !spoken,
      take: 1,
      // One row is wanted, and the newest of the person's own blank chats is usually it.
      batches: REUSE_BATCHES,
    })
    if (empty) return { kind: 'reused', thread: { id: empty.id, channelId: empty.channelId, title: DEFAULT_CONVERSATION_TITLE } }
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
  if (opener) {
    await prisma.agentConversationStartReceipt.create({
      data: { ...opener.key, inputHash: opener.inputHash, channelId, threadId: thread.id },
    })
  }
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
    teamId: string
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
      ...buildViewerThreadWhere(input.userId, input.organizationId, input.teamId),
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
      teamId: input.teamId,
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
