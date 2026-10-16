import { Prisma, type PrismaClient } from '@prisma/client'
import {
  partitionByDisclosure, resolveDisclosureViewer,
  resolveGrantedScopeKeysForMessages, resolveRoomSharedMessages, soleReaderOfChannel,
  viewerSatisfiesBasis, type DisclosureViewer, type LiveEntitlements,
} from '@nessie/runtime'
import { parseAgentId, parseThreadId, parseUserId, type UoaSessionIdentity } from '@nessie/schemas'
import { type MessageWithReactions } from '@nessie/team-admin'
import type { ThreadMessageRecord } from '../contracts/messaging.js'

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

const mapThreadMessageRecord = (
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
        displayName: message.user.displayName,
        avatarUrl: message.user.avatarUrl ?? undefined,
        avatarAttachmentId: message.user.avatarAttachmentId ?? undefined,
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

/** What `soleReaderOfChannel` needs of a room: at most two members tell. */
const soleReaderChannelSelect = {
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
const isSoleReader = (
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
    uoaIdentity?: UoaSessionIdentity
    liveEntitlements?: LiveEntitlements
    userId: string
  },
): Promise<ThreadMessageRecord> => {
  if (!viewer || message.basisScopes.length === 0) {
    const counts = await loadAttachmentCounts(prisma, [message.id])
    return mapThreadMessageRecord(message, counts.get(message.id) ?? 0)
  }
  const channel = message.basisScopes.length > 0
    ? await prisma.channel.findUnique({ where: { id: viewer.channelId }, select: soleReaderChannelSelect })
    : null
  const records = await projectMessageRecords(prisma, [message], { ...viewer, channel })
  return records[0]!
}



/** Batch rich projection shared by history pages and bounded inbox previews. */
export const projectMessageRecords = async (
  prisma: PrismaClient,
  messages: MessageWithReactions[],
  input: {
    channel: Prisma.ChannelGetPayload<{ select: typeof soleReaderChannelSelect }> | null
    channelsByThreadId?: Map<string, Prisma.ChannelGetPayload<{ select: typeof soleReaderChannelSelect }>>
    organizationId?: string
    teamId?: string | null
    userId?: string
    uoaIdentity?: UoaSessionIdentity
    liveEntitlements?: LiveEntitlements
    viewer?: DisclosureViewer
    attachmentCounts?: Map<string, number>
    unreadReplies?: Map<string, number>
  },
): Promise<ThreadMessageRecord[]> => {
  const attachmentCounts = input.attachmentCounts ?? await loadAttachmentCounts(prisma, messages.map((row) => row.id))
  const unreadReplies = input.unreadReplies ?? new Map<string, number>()
  // Disclosure predicate: a caller who does not satisfy a message's basis gets
  // the row without its content, so the feed shows a placeholder rather than an
  // unexplained hole.
  const viewer = input.viewer ?? (input.organizationId
    ? await resolveDisclosureViewer(prisma, input.organizationId, input.userId, {
      requiredScopes: messages.flatMap((message) => message.basisScopes),
      teamId: input.teamId ?? null,
      uoaIdentity: input.uoaIdentity,
      liveEntitlements: input.liveEntitlements,
    })
    : ({ kind: 'autonomous' } as const))

  // Grants are consulted only for the messages the predicate would otherwise
  // withhold, so an unrestricted page costs no extra queries at all.
  const provisional = partitionByDisclosure(messages, viewer)
  const channelFor = (row: MessageWithReactions) => input.channelsByThreadId?.get(row.threadId) ?? input.channel
  const grantChannelId = messages.map((row) => channelFor(row)?.id).find(Boolean) ?? null
  const organizationId = input.organizationId ?? messages.map((row) => channelFor(row)?.organizationId).find(Boolean)
  const sharedHere = viewer.kind === 'user' && grantChannelId && organizationId
    ? await resolveRoomSharedMessages(prisma, {
      channelId: grantChannelId,
      messages: provisional.visible
        .filter((row) => row.basisScopes.length > 0 && !isSoleReader(channelFor(row), viewer.userId))
        .map((row) => ({
          agentId: row.agentId, basis: row.basisScopes, disclosureSources: row.disclosureSources,
          destinationChannelId: channelFor(row)?.id, messageId: row.id,
        })),
      organizationId,
    }) : new Map<string, string>()
  // One batched resolution for the whole page. Resolving grants row by row cost
  // two round trips per withheld row, in series, on the product's most-executed
  // read; the page-wide form is a fixed two queries plus one per distinct
  // granter.
  const grantsByMessage = input.organizationId && viewer.kind === 'user' && grantChannelId
    ? await resolveGrantedScopeKeysForMessages(prisma, {
      channelId: grantChannelId,
      messages: provisional.withheld.map((row) => ({
        agentId: row.agentId,
        basis: row.basisScopes,
        disclosureSources: row.disclosureSources,
        destinationChannelId: channelFor(row)?.id,
        messageId: row.id,
      })),
      organizationId: input.organizationId,
      viewerChannelIds: viewer.scopes
        .filter((scope) => scope.scopeType === 'channel')
        .map((scope) => scope.scopeId),
      viewerUserId: viewer.userId,
    })
    : new Map<string, Set<string>>()
  const withheldIds = new Set<string>()
  // Everything the predicate admitted without consulting grants is read on the
  // caller's own entitlement, so it stays shareable.
  const grantOnlyIds = new Set<string>()
  for (const row of provisional.withheld) {
    const granted = grantsByMessage.get(row.id) ?? new Set<string>()
    if (viewerSatisfiesBasis(row.basisScopes, viewer, granted)) {
      // Readable only because a grant said so — readable, but not theirs to
      // pass on.
      grantOnlyIds.add(row.id)
    } else {
      withheldIds.add(row.id)
    }
  }

  return messages.map((row) => ({ ...mapThreadMessageRecord(
          row,
          attachmentCounts.get(row.id) ?? 0,
          withheldIds.has(row.id),
          !grantOnlyIds.has(row.id),
          viewer.kind !== 'user' || isSoleReader(channelFor(row), viewer.userId) || sharedHere.has(row.id)
            ? false
            : (() => {
              const authors = new Set(row.disclosureSources.map((source) => source.sourceAuthorUserId))
              const hasUnattributedChannelSource = row.basisScopes.some((scope) =>
                scope.scopeType === 'channel')
                && (authors.size === 0 || authors.has(null))
              return !hasUnattributedChannelSource
                && (authors.size === 0 || (authors.size === 1 && authors.has(viewer.userId)))
            })(),
        ), unreadReplyCount: unreadReplies.get(row.id) ?? 0 }))
}

export { soleReaderChannelSelect }
