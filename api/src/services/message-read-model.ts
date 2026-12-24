import { loadAttachmentCounts } from './message-attachment-counts.js'
import { Prisma } from '@prisma/client'
import type { PrismaClient } from '@prisma/client'
import {
  canUserReadDisclosureBasis,
  partitionByDisclosure,
  resolveDisclosureViewer,
  resolveGrantedScopeKeysForMessages,
  resolveRoomSharedMessages,
  soleReaderOfChannel,
  viewerMayShareDisclosure,
  viewerSatisfiesBasis,
} from '@nessie/runtime'
import {
  createChatSurface,
  parseAgentId,
  parseThreadId,
  parseUserId,
  TicketWorkThreadEventSchema,
  type UoaSessionIdentity, type AuthorizedActionContext,
} from '@nessie/schemas'
import { messageInclude, type MessageWithReactions, type LivePersonDisplayResolver } from '@nessie/team-admin'
import { loadUnreadReplyCounts } from '@nessie/team-admin/feed-visibility'

import { projectMessageAuthors } from './message-author-display.js'
import type { ThreadMessageRecord } from '../contracts/messaging.js'

/**
 * Row → wire mapper and thread feed loader (`messageInclude` is re-exported
 * from `@nessie/team-admin` so API and worker share one shape).
 */

export { messageInclude, loadAttachmentCounts }
export type { MessageWithReactions }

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
  // A private-conversation reply is shareable by a reader of every conversation
  // it came from (`viewerMayShareDisclosure`), and nothing is shareable in a
  // room whose one reader is this viewer (`isSoleReader`): there is nobody
  // else to share it with.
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
  chatSurface: withheld || message.deletedAt
    ? undefined : createChatSurface(message.id, message.metadata, message.threadId, message.role),
  metadata:
    !message.deletedAt && !withheld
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
    sourceActor?: AuthorizedActionContext
    signedThreadRead?: boolean
    personDisplays?: LivePersonDisplayResolver
    channelId: string
    organizationId: string
    /** The reader's selected team; a basis is judged inside it. */
    teamId?: string | null
    uoaIdentity?: UoaSessionIdentity
    userId: string
  },
): Promise<ThreadMessageRecord> => {
  const counts = await loadAttachmentCounts(prisma, [message.id])
  const count = counts.get(message.id) ?? 0
  const project = async (record: ThreadMessageRecord) => viewer?.teamId
    ? (await projectMessageAuthors(prisma, [record], {organizationId:viewer.organizationId,
      teamId:viewer.teamId,uoaIdentity:viewer.uoaIdentity},viewer.personDisplays))[0] ?? record : record
  if (!viewer || message.basisScopes.length === 0) {
    return project(mapThreadMessageRecord(message, count))
  }
  // Two questions, not one: may they read it, and is that on their own
  // entitlement? A grant recipient reads it but may not pass it on.
  const messageViewer = await resolveDisclosureViewer(
    prisma,
    viewer.organizationId,
    viewer.userId,
    { sourceActor: viewer.sourceActor, signedThreadRead: viewer.signedThreadRead, teamId: viewer.teamId ?? null,
      uoaIdentity: viewer.uoaIdentity, requiredScopes: message.basisScopes },
  )
  const direct = viewerSatisfiesBasis(message.basisScopes, messageViewer)
  if (direct) {
    const [channel, sharedHere] = await Promise.all([
      prisma.channel.findUnique({
        where: { id: viewer.channelId },
        select: soleReaderChannelSelect,
      }),
      resolveRoomSharedMessages(prisma, {
        channelId: viewer.channelId, sourceActor: viewer.sourceActor,
        messages: [{
          agentId: message.agentId,
          basis: message.basisScopes,
          disclosureSources: message.disclosureSources,
          messageId: message.id,
        }],
        organizationId: viewer.organizationId,
      }),
    ])
    return project(mapThreadMessageRecord(
      message,
      count,
      false,
      true,
      // Already shared into its room: the room reads it, so there is nothing
      // left to offer.
      !sharedHere.has(message.id)
      && !isSoleReader(channel, viewer.userId)
      && viewerMayShareDisclosure(message, messageViewer),
    ))
  }
  const readable = await canUserReadDisclosureBasis(prisma, {
    agentId: message.agentId,
    basis: message.basisScopes,
    channelId: viewer.channelId, sourceActor: viewer.sourceActor,
    disclosureSources: message.disclosureSources,
    messageId: message.id,
    organizationId: viewer.organizationId,
    uoaIdentity: viewer.uoaIdentity,
    userId: viewer.userId,
  })
  return project(mapThreadMessageRecord(message, count, !readable, false))
}

/**
 * The `system` rows a thread feed does show: a ticket work thread's compact
 * event rows (`metadata.ticketWorkEvent`), which say why its agent woke or why
 * the platform stopped it (docs/standards/ticket-work.md → "What the project
 * sees"). Matched by the row's own closed `kind`, so a kickoff — which carries
 * none — stays hidden.
 */
const TICKET_WORK_EVENT_ROWS: Prisma.MessageWhereInput = {
  role: 'system',
  OR: TicketWorkThreadEventSchema.options.map((option) => ({
    metadata: { path: ['ticketWorkEvent', 'kind'], equals: option.shape.kind.value },
  })),
}

// What a conversation opens with; the feed reads older pages as a person scrolls up.
const DEFAULT_MESSAGE_PAGE_SIZE = 40
const MAX_MESSAGE_PAGE_SIZE = 200

const parseMessageCursor = (
  raw: string,
): { cursorDate: Date; cursorId: string } | null => {
  const [isoPart, idPart] = raw.split('|')
  if (!isoPart || !idPart) return null
  const date = new Date(isoPart)
  if (Number.isNaN(date.getTime())) return null
  return { cursorDate: date, cursorId: idPart }
}

export type ListThreadMessagesPage = {
  data: ThreadMessageRecord[]
  meta: {
    hasMore: boolean
    nextCursor: string | null
    // Chat history only walks backwards (into older messages), so there is no
    // forward cursor — always null, kept only to satisfy the one envelope.
    prevCursor: null
  }
  /** Server timestamp captured before querying, emitted as X-Nessie-Sync-At. */
  syncAt: string
}

export const listThreadMessages = async (
  prisma: PrismaClient,
  threadId: string,
  options: {
    sourceActor?: AuthorizedActionContext
    signedThreadRead?: boolean
    personDisplays?: LivePersonDisplayResolver
    before?: string
    after?: string
    updatedSince?: string
    fromCreatedAt?: string
    /**
     * Nothing from this moment on: the supervisors' read stops where a
     * supervised member's messages still wait for their judgement
     * (`supervisorHeldFrom`, docs/standards/member-supervision.md).
     */
    heldFrom?: Date | null
    limit?: number
    senderId?: string
    rootMessageId?: string
    /** Voice uses one chronological window across the authorised thread. */
    includeReplies?: boolean
    /**
     * Who is reading. Required for the disclosure predicate; omitting them
     * yields an autonomous viewer, which sees unrestricted messages only.
     */
    organizationId?: string
    /** The reader's selected team; a basis is judged inside it. */
    teamId?: string | null
    viewerUserId?: string
    includeAuthorSendKeys?: boolean
    uoaIdentity?: UoaSessionIdentity
  } = {},
): Promise<ListThreadMessagesPage> => {
  const syncAt = typeof prisma.$queryRaw === 'function'
    ? await prisma.$queryRaw<[{ now: Date }]>`SELECT clock_timestamp() AS now`
        .then((r) => (r[0]?.now ? new Date(r[0].now).toISOString() : new Date().toISOString()))
        .catch(() => new Date().toISOString())
    : new Date().toISOString()
  const isDeltaQuery = Boolean(options.updatedSince)
  const limit = Math.min(
    options.limit ?? (isDeltaQuery ? MAX_MESSAGE_PAGE_SIZE : DEFAULT_MESSAGE_PAGE_SIZE),
    MAX_MESSAGE_PAGE_SIZE,
  )

  // Internal `system`-role messages (e.g. the personal assistant's scheduled
  // kickoff prompt) drive a run but are never rendered in the thread feed —
  // except a ticket work thread's event rows, which exist to be seen.
  // The default feed lists top-level posts only (rootMessageId null); passing
  // a root id lists that root's replies (#233).
  const where: Prisma.MessageWhereInput = {
    threadId,
    OR: [{ role: { not: 'system' } }, TICKET_WORK_EVENT_ROWS, {
      role: 'system', OR: ['requested', 'requestClosed', 'granted'].map(equals => ({
        metadata: { path: ['channelAccess'], equals },
      })),
    }],
    ...(options.includeReplies && !options.rootMessageId ? {} : { rootMessageId: options.rootMessageId ?? null }),
  }
  const andClauses: Prisma.MessageWhereInput[] = []

  if (options.before) {
    const parsed = parseMessageCursor(options.before)
    if (parsed) {
      andClauses.push({
        OR: [
          { createdAt: { lt: parsed.cursorDate } },
          { createdAt: parsed.cursorDate, id: { lt: parsed.cursorId } },
        ],
      })
    }
  }

  const parseIso = (raw?: string): Date | null => {
    if (!raw) return null
    const d = new Date(raw)
    return Number.isNaN(d.getTime()) ? null : d
  }
  const afterDate = parseIso(options.after)
  if (afterDate) andClauses.push({ createdAt: { gt: afterDate } })
  // 60s overlap guards against slow-committing writes; basisScopes re-evaluates
  // expiry, scope-grant revocations, and membership changes in the loaded window.
  const updatedSinceDate = parseIso(options.updatedSince)
  if (updatedSinceDate) {
    const floor = new Date(updatedSinceDate.getTime() - 60_000)
    andClauses.push({ OR: [{ updatedAt: { gte: floor } }, { basisScopes: { some: {} } }] })
  }
  const fromCreatedAtDate = parseIso(options.fromCreatedAt)
  if (fromCreatedAtDate) andClauses.push({ createdAt: { gte: fromCreatedAtDate } })
  if (options.heldFrom) andClauses.push({ createdAt: { lt: options.heldFrom } })
  if (options.senderId) andClauses.push({ OR: [{ userId: options.senderId }, { agentId: options.senderId }] })
  if (andClauses.length > 0) where.AND = andClauses

  // Keyset pagination over (createdAt, id). We fetch the newest page first
  // (DESC) so an empty `before` returns the most recent messages, then reverse
  // to ascending for the response so the UI renders chronologically.
  const rows = await prisma.message.findMany({
    where,
    orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
    take: limit + 1,
    include: messageInclude,
  })

  const hasMore = rows.length > limit
  const page = hasMore ? rows.slice(0, limit) : rows
  const oldest = page.at(-1)
  const hasBasis = page.some((row) => row.basisScopes.length > 0)
  const [attachmentCounts, unreadReplies, viewer, threadChannel] = await Promise.all([
    loadAttachmentCounts(prisma, page.map((row) => row.id)),
    options.viewerUserId && !options.rootMessageId
      ? loadUnreadReplyCounts(
          prisma, page.filter((row) => row.replyCount > 0).map((row) => row.id), options.viewerUserId,
        )
      : Promise.resolve(new Map<string, number>()),
    // Disclosure predicate: a caller who does not satisfy a message's basis gets
    // the row without its content, so the feed shows a placeholder rather than an
    // unexplained hole.
    options.organizationId
      ? resolveDisclosureViewer(prisma, options.organizationId, options.viewerUserId, {
          signedThreadRead: options.signedThreadRead,
          requiredScopes: page.flatMap((message) => message.basisScopes),
          teamId: options.teamId ?? null, sourceActor: options.sourceActor,
          uoaIdentity: options.uoaIdentity,
        })
      : Promise.resolve({ kind: 'autonomous' } as const),
    // The room is read only when a row carries a basis: for the grants of a
    // withheld row, and to know whether this viewer is its only reader.
    hasBasis
      ? prisma.thread.findUnique({
          where: { id: threadId },
          select: { channel: { select: soleReaderChannelSelect } },
        }).then((row) => row?.channel ?? null)
      : Promise.resolve(null),
  ])

  // Grants are consulted only for the messages the predicate would otherwise
  // withhold, so an unrestricted page costs no extra queries at all.
  const provisional = partitionByDisclosure(page, viewer)
  const grantChannelId = provisional.withheld.length > 0 ? threadChannel?.id ?? null : null
  const soleReader = viewer.kind === 'user' && isSoleReader(threadChannel, viewer.userId)
  // A post already shared into this room offers its reader nothing to share.
  // Shared-status and withheld-grant lookups are independent so they run together.
  const [sharedHere, grantsByMessage] = await Promise.all([
    viewer.kind === 'user' && threadChannel && !soleReader
      ? resolveRoomSharedMessages(prisma, {
          channelId: threadChannel.id, sourceActor: options.sourceActor,
          messages: provisional.visible
            .filter((row) => row.basisScopes.length > 0)
            .map((row) => ({
              agentId: row.agentId,
              basis: row.basisScopes,
              disclosureSources: row.disclosureSources,
              messageId: row.id,
            })),
          organizationId: options.organizationId ?? threadChannel.organizationId,
        })
      : Promise.resolve(new Map<string, string>()),
    options.organizationId && viewer.kind === 'user' && grantChannelId
      ? resolveGrantedScopeKeysForMessages(prisma, {
          channelId: grantChannelId, sourceActor: options.sourceActor,
          messages: provisional.withheld.map((row) => ({
            agentId: row.agentId,
            basis: row.basisScopes,
            disclosureSources: row.disclosureSources,
            messageId: row.id,
          })),
          organizationId: options.organizationId,
          viewerChannelIds: viewer.scopes
            .filter((scope) => scope.scopeType === 'channel')
            .map((scope) => scope.scopeId),
          viewerUserId: viewer.userId,
        })
      : Promise.resolve(new Map<string, Set<string>>()),
  ])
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

  return {
    data: await projectMessageAuthors(prisma, page
      .slice()
      .reverse()
      .map((row) =>
        ({ ...mapThreadMessageRecord(
          row,
          attachmentCounts.get(row.id) ?? 0,
          withheldIds.has(row.id),
          !grantOnlyIds.has(row.id),
          viewer.kind === 'user' && !soleReader && !sharedHere.has(row.id)
            && viewerMayShareDisclosure(row, viewer),
        ),
          ...(options.includeAuthorSendKeys && viewer.kind === 'user' && viewer.userId === row.userId
            && row.role === 'user' && row.clientMessageId && !row.deletedAt && !withheldIds.has(row.id)
            ? { clientMessageId: row.clientMessageId }
            : {}),
          unreadReplyCount: unreadReplies.get(row.id) ?? 0,
        })), options.organizationId && options.teamId ? {
          organizationId: options.organizationId,
          teamId: options.teamId, uoaIdentity: options.uoaIdentity,
        } : undefined, options.personDisplays),
    meta: {
      hasMore,
      nextCursor: hasMore && oldest ? `${oldest.createdAt.toISOString()}|${oldest.id}` : null,
      // Chat history only walks backwards (into older messages), so there is no
      // forward cursor.
      prevCursor: null,
    },
    syncAt,
  }
}
