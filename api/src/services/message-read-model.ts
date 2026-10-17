import { Prisma } from '@prisma/client'
import type { PrismaClient } from '@prisma/client'
import {
  canUserReadDisclosureBasis,
  resolveDisclosureViewer,
  resolveRoomSharedMessages,
  soleReaderOfChannel,
  viewerSatisfiesBasis,
} from '@nessie/runtime'
import {
  parseAgentId,
  parseThreadId,
  parseUserId,
  type ThreadMessageRecord,
  type UoaSessionIdentity,
} from '@nessie/schemas'
import {
  hydrateMessageAuthors,
  messageInclude,
  type MessageWithReactions,
} from '@nessie/team-admin'


/**
 * How a stored message row is shaped and hydrated for a reader.
 *
 * This is the bottom of the messaging stack: the Prisma `include` every writer
 * and reader shares, the row → wire mapper, and the thread feed. It owns no
 * mutation and no read cursor, so `message-create.ts` can depend on it without
 * the two files importing each other — the cycle that used to exist while the
 * shared shape lived in a module that also wrote.
 *
 * The `include` itself now lives in `@nessie/team-admin`, because the worker
 * authors messages too (the DeepSignal digest); it is re-exported here so this
 * module stays the one place the API asks for the shared shape.
 */

export { messageInclude }
export type { MessageWithReactions }

/**
 * How many attachments each of these messages carries.
 *
 * One grouped query per page — the feed previously mounted an attachment fetch
 * per rendered row, so a 200-message channel issued 200 requests to learn that
 * 199 of them had nothing. `Attachment.messageId` is deliberately a bare
 * indexed column with no FK relation (adding one would change delete
 * semantics), so this groups by that column rather than using an include.
 */
export const loadAttachmentCounts = async (
  prisma: PrismaClient,
  messageIds: string[],
): Promise<Map<string, number>> => {
  if (messageIds.length === 0) {
    return new Map()
  }
  const rows = await prisma.attachment.groupBy({
    by: ['messageId'],
    where: { messageId: { in: messageIds } },
    _count: { _all: true },
  })
  const counts = new Map<string, number>()
  for (const row of rows) {
    if (row.messageId) {
      counts.set(row.messageId, row._count._all)
    }
  }
  return counts
}

export const mapThreadMessageRecord = (
  message: MessageWithReactions,
  // Omitted when the caller genuinely cannot know: the client then falls back
  // to fetching the attachment list, so a real attachment is never hidden.
  attachmentCount?: number,
  // True when the caller does not satisfy this message's disclosure basis. The
  // row is still returned — the client renders a placeholder — but never its
  // content. Withholding the row entirely would leave an unexplained gap.
  withheld = false,
  // Whether the caller satisfies the basis *directly*, rather than through a
  // grant someone gave them. Only a direct reader may share onward: a grant
  // recipient's share is refused by the server anyway, so offering them the
  // control was an affordance that could only fail. Defaults true for callers
  // that cannot distinguish, which is the pre-existing behaviour.
  readableWithoutGrant = true,
  // A private-conversation reply is shareable only by its original author, and
  // nothing is shareable in a room whose one reader is this viewer
  // (`isSoleReader`): there is nobody else to share it with.
  viewerMayShare = true,
): ThreadMessageRecord => ({
  attachmentCount: withheld ? 0 : attachmentCount,
  ...(withheld
    ? { restricted: true as const }
    : message.basisScopes.length > 0 && readableWithoutGrant && viewerMayShare
      // Readable on their own entitlement, and drew on restricted sources — so
      // this reader is the one who can share it. Private material offers no
      // standing rule.
      ? {
          restrictedSources: true as const,
          canShareStanding: message.disclosureSources.length === 0
            && !message.basisScopes.some((s) => s.scopeType === 'user'),
        }
      : {}),
  id: message.id,
  threadId: parseThreadId(message.threadId),
  agentId: message.agentId ? parseAgentId(message.agentId) : undefined,
  onBehalfOfUserId: message.onBehalfOfUserId ?? undefined,
  userId: message.userId ? parseUserId(message.userId) : undefined,
  author: message.user
    ? {
        id: message.user.id,
        displayName: null,
      }
    : undefined,
  role: message.role,
  isAnnouncement: message.isAnnouncement,
  requiresConfirmation: message.requiresConfirmation,
  // Soft-deleted rows are returned as tombstones — content is already blanked
  // at delete time, but never surface stale content even if that changes.
  // A withheld message is the same shape: the row exists, the content does not.
  content: message.deletedAt || withheld ? '' : message.content,
  createdAt: message.createdAt.toISOString(),
  // Reply threads (#233): set on replies; the materialized reply metadata is
  // carried on root messages.
  rootMessageId: message.rootMessageId ?? undefined,
  replyCount: message.replyCount,
  lastReplyAt: message.lastReplyAt ? message.lastReplyAt.toISOString() : undefined,
  editedAt: message.editedAt ? message.editedAt.toISOString() : null,
  deletedAt: message.deletedAt ? message.deletedAt.toISOString() : null,
  // Metadata is derived from the content it accompanies — tool activity, watch
  // status text, run-stop reasons, document references, embed ids — and the
  // admin renders cards from it *outside* the placeholder branch, including an
  // actionable Continue button. A withheld row carries none of it.
  metadata:
    !withheld
    && message.metadata
    && typeof message.metadata === 'object'
    && !Array.isArray(message.metadata)
      ? (message.metadata as Record<string, unknown>)
      : undefined,
  // The social envelope names people, not just volume: who reacted to material
  // you cannot read, and who is in the sub-conversation about it. `replyCount`
  // and `lastReplyAt` stay — replies carry their own basis and are gated
  // independently, so a reader may well be entitled to some of them, and a
  // placeholder that admits a conversation exists is honest.
  replyParticipantIds: withheld ? [] : message.replyParticipantIds,
  reactions: withheld ? [] : message.reactions.map((r) => ({
    id: r.id,
    messageId: r.messageId,
    agentId: r.agentId ? parseAgentId(r.agentId) : undefined,
    onBehalfOfUserId: r.onBehalfOfUserId ?? undefined,
    userId: r.userId ? parseUserId(r.userId) : undefined,
    emoji: r.emoji,
    createdAt: r.createdAt.toISOString(),
  })),
})

export const mapMessageRecord = (
  message: MessageWithReactions,
  attachmentCount?: number,
): ThreadMessageRecord => mapThreadMessageRecord(message, attachmentCount)

export const hydrateMessageRecordAuthors = async (
  prisma: PrismaClient,
  records: ThreadMessageRecord[],
  input: { organizationId: string; teamId: string; userId?: string; uoaIdentity?: UoaSessionIdentity },
): Promise<ThreadMessageRecord[]> => {
  const hydrated = await hydrateMessageAuthors(
    prisma,
    records.map((record) => ({ id: record.id, user: record.author ? { id: record.author.id } : null })),
    input,
  )
  const byMessageId = new Map(hydrated.map((item) => [item.id, item.user]))
  return records.map((record) => {
    if (!record.author) return record
    const author = byMessageId.get(record.id)
    return {
      ...record,
      author: {
        id: record.author.id,
        displayName: author?.displayName ?? null,
        avatarUrl: author?.avatarUrl ?? undefined,
        avatarAttachmentId: author?.avatarAttachmentId ?? undefined,
      },
    }
  })
}

/** What `soleReaderOfChannel` needs of a room: at most two members tell. */
export const soleReaderChannelSelect = {
  id: true,
  dmKey: true,
  organizationId: true,
  systemChannelType: true,
  members: { select: { userId: true }, take: 2 },
} satisfies Prisma.ChannelSelect

/**
 * Whether this viewer is a room's whole audience — their own Personal
 * Assistant DM, a global or private agent's home, or their DM with a shared
 * agent (`soleReaderOfChannel`). A reply they
 * read there has reached everyone who can read the room, so the card saying
 * its sources "aren't available to everyone who can read this channel" would
 * be false, and its Share button would reach nobody.
 */
export const isSoleReader = (
  channel: Prisma.ChannelGetPayload<{ select: typeof soleReaderChannelSelect }> | null | undefined,
  viewerUserId: string,
): boolean => (channel ? soleReaderOfChannel(channel) === viewerUserId : false)

/** `mapMessageRecord` for a single row whose attachment count is not yet known. */
export const mapMessageRecordWithAttachments = async (
  prisma: PrismaClient,
  message: MessageWithReactions,
  // Who is reading, for the disclosure predicate. The list endpoint has always
  // withheld restricted content; this single-message read did not, because the
  // mapper was called with two arguments and `withheld` fell to its `false`
  // default — handing the caller the verbatim content of a reply they are not
  // entitled to, plus the share affordance for it. The admin hits this route on
  // a cold deep-link into a reply thread, so it was reachable from the product.
  // Omitting `viewer` keeps the unrestricted behaviour for internal callers that
  // have already authorized the read.
  viewer?: {
    channelId: string
    organizationId: string
    /** The reader's selected team; a basis is judged inside it. */
    teamId?: string | null
    /** Context for the exact-team author projection. */
    userId: string
    uoaIdentity?: UoaSessionIdentity
  },
): Promise<ThreadMessageRecord> => {
  const counts = await loadAttachmentCounts(prisma, [message.id])
  const count = counts.get(message.id) ?? 0
  if (!viewer || message.basisScopes.length === 0) {
    const record = mapThreadMessageRecord(message, count)
    return viewer?.teamId
      ? (await hydrateMessageRecordAuthors(prisma, [record], {
        organizationId: viewer.organizationId,
        teamId: viewer.teamId,
        userId: viewer.userId,
        uoaIdentity: viewer.uoaIdentity,
      }))[0]!
      : record
  }
  // Two questions, not one: may they read it, and is that on their own
  // entitlement? A grant recipient reads it but may not pass it on.
  const messageViewer = await resolveDisclosureViewer(
    prisma,
    viewer.organizationId,
    viewer.userId,
    { teamId: viewer.teamId ?? null, uoaIdentity: viewer.uoaIdentity, requiredScopes: message.basisScopes },
  )
  const direct = viewerSatisfiesBasis(message.basisScopes, messageViewer)
  if (direct) {
    const authors = new Set(message.disclosureSources.map((source) => source.sourceAuthorUserId))
    const hasUnattributedChannelSource = message.basisScopes.some((scope) =>
      scope.scopeType === 'channel')
      && (authors.size === 0 || authors.has(null))
    const [channel, sharedHere] = await Promise.all([
      prisma.channel.findUnique({
        where: { id: viewer.channelId },
        select: soleReaderChannelSelect,
      }),
      resolveRoomSharedMessages(prisma, {
        channelId: viewer.channelId,
        messages: [{
          agentId: message.agentId,
          basis: message.basisScopes,
          disclosureSources: message.disclosureSources,
          messageId: message.id,
        }],
        organizationId: viewer.organizationId,
      }),
    ])
    const record = mapThreadMessageRecord(
      message,
      count,
      false,
      true,
      // Already shared into its room: the room reads it, so there is nothing
      // left to offer.
      !sharedHere.has(message.id)
      && !isSoleReader(channel, viewer.userId)
      && !hasUnattributedChannelSource
      && (authors.size === 0 || (authors.size === 1 && authors.has(viewer.userId))),
    )
    return viewer.teamId
      ? (await hydrateMessageRecordAuthors(prisma, [record], {
        organizationId: viewer.organizationId,
        teamId: viewer.teamId,
        userId: viewer.userId,
        uoaIdentity: viewer.uoaIdentity,
      }))[0]!
      : record
  }
  const readable = await canUserReadDisclosureBasis(prisma, {
    agentId: message.agentId,
    basis: message.basisScopes,
    channelId: viewer.channelId,
    disclosureSources: message.disclosureSources,
    messageId: message.id,
    organizationId: viewer.organizationId,
    uoaIdentity: viewer.uoaIdentity,
    userId: viewer.userId,
  })
  const record = mapThreadMessageRecord(message, count, !readable, false)
  return viewer.teamId
    ? (await hydrateMessageRecordAuthors(prisma, [record], {
      organizationId: viewer.organizationId,
      teamId: viewer.teamId,
      userId: viewer.userId,
      uoaIdentity: viewer.uoaIdentity,
    }))[0]!
    : record
}

/**
 * The `system` rows a thread feed does show: a ticket work thread's compact
 * event rows (`metadata.ticketWorkEvent`), which say why its agent woke or why
 * the platform stopped it (docs/standards/ticket-work.md → "What the project
 * sees"). Matched by the row's own closed `kind`, so a kickoff — which carries
 * none — stays hidden.
 */
