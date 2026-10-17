import { Prisma } from '@prisma/client'
import type { PrismaClient } from '@prisma/client'
import {
  partitionByDisclosure,
  resolveDisclosureViewer,
  resolveGrantedScopeKeysForMessages,
  resolveRoomSharedMessages,
  viewerSatisfiesBasis,
} from '@nessie/runtime'
import { TicketWorkThreadEventSchema, type ThreadMessageRecord, type UoaSessionIdentity } from '@nessie/schemas'
import { loadUnreadReplyCounts, messageInclude } from '@nessie/team-admin'

import {
  hydrateMessageRecordAuthors,
  isSoleReader,
  loadAttachmentCounts,
  mapThreadMessageRecord,
  soleReaderChannelSelect,
} from './message-read-model.js'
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
}

export const listThreadMessages = async (
  prisma: PrismaClient,
  threadId: string,
  options: {
    before?: string
    after?: string
    limit?: number
    senderId?: string
    rootMessageId?: string
    /**
     * Who is reading. Required for the disclosure predicate; omitting them
     * yields an autonomous viewer, which sees unrestricted messages only.
     */
    organizationId?: string
    /** The reader's selected team; a basis is judged inside it. */
    teamId?: string | null
    viewerUserId?: string
    uoaIdentity?: UoaSessionIdentity
  } = {},
): Promise<ListThreadMessagesPage> => {
  const limit = Math.min(options.limit ?? DEFAULT_MESSAGE_PAGE_SIZE, MAX_MESSAGE_PAGE_SIZE)

  // Internal `system`-role messages (e.g. the personal assistant's scheduled
  // kickoff prompt) drive a run but are never rendered in the thread feed —
  // except a ticket work thread's event rows, which exist to be seen.
  // The default feed lists top-level posts only (rootMessageId null); passing
  // a root id lists that root's replies (#233).
  const where: Prisma.MessageWhereInput = {
    threadId,
    OR: [{ role: { not: 'system' } }, TICKET_WORK_EVENT_ROWS],
    rootMessageId: options.rootMessageId ?? null,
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

  // `before`/`after` may also be plain ISO timestamps (createdAt range filter),
  // distinct from the keyset cursor encoding "iso|id". A keyset cursor parse
  // already consumed `before`; otherwise treat it as a range bound.
  if (options.after) {
    const afterDate = new Date(options.after)
    if (!Number.isNaN(afterDate.getTime())) {
      andClauses.push({ createdAt: { gt: afterDate } })
    }
  }
  if (options.senderId) {
    andClauses.push({
      OR: [{ userId: options.senderId }, { agentId: options.senderId }],
    })
  }

  if (andClauses.length > 0) {
    where.AND = andClauses
  }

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
  const attachmentCounts = await loadAttachmentCounts(prisma, page.map((row) => row.id))
  const unreadReplies = options.viewerUserId && !options.rootMessageId
    ? await loadUnreadReplyCounts(
      prisma, page.filter((row) => row.replyCount > 0).map((row) => row.id), options.viewerUserId,
    )
    : new Map<string, number>()

  // Disclosure predicate: a caller who does not satisfy a message's basis gets
  // the row without its content, so the feed shows a placeholder rather than an
  // unexplained hole.
  const viewer = options.organizationId
    ? await resolveDisclosureViewer(prisma, options.organizationId, options.viewerUserId, {
      requiredScopes: page.flatMap((message) => message.basisScopes),
      teamId: options.teamId ?? null,
      uoaIdentity: options.uoaIdentity,
    })
    : ({ kind: 'autonomous' } as const)

  // Grants are consulted only for the messages the predicate would otherwise
  // withhold, so an unrestricted page costs no extra queries at all.
  const provisional = partitionByDisclosure(page, viewer)
  // The room is read only when a row carries a basis: for the grants of a
  // withheld row, and to know whether this viewer is its only reader.
  const threadChannel = page.some((row) => row.basisScopes.length > 0)
    ? (await prisma.thread.findUnique({
      where: { id: threadId },
      select: { channel: { select: soleReaderChannelSelect } },
    }))?.channel ?? null
    : null
  const grantChannelId = provisional.withheld.length > 0 ? threadChannel?.id ?? null : null
  const soleReader = viewer.kind === 'user' && isSoleReader(threadChannel, viewer.userId)
  // A post already shared into this room offers its reader nothing to share.
  const sharedHere = viewer.kind === 'user' && threadChannel && !soleReader
    ? await resolveRoomSharedMessages(prisma, {
      channelId: threadChannel.id,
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
    : new Map<string, string>()
  // One batched resolution for the whole page. Resolving grants row by row cost
  // two round trips per withheld row, in series, on the product's most-executed
  // read; the page-wide form is a fixed two queries plus one per distinct
  // granter.
  const grantsByMessage = options.organizationId && viewer.kind === 'user' && grantChannelId
    ? await resolveGrantedScopeKeysForMessages(prisma, {
      channelId: grantChannelId,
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

  const records = page
      .slice()
      .reverse()
      .map((row) =>
        ({ ...mapThreadMessageRecord(
          row,
          attachmentCounts.get(row.id) ?? 0,
          withheldIds.has(row.id),
          !grantOnlyIds.has(row.id),
          viewer.kind !== 'user' || soleReader || sharedHere.has(row.id)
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
  const hydratedRecords = options.organizationId && options.teamId
    ? await hydrateMessageRecordAuthors(prisma, records, {
      organizationId: options.organizationId,
      teamId: options.teamId,
      userId: options.viewerUserId,
      uoaIdentity: options.uoaIdentity,
    })
    : records

  return {
    data: hydratedRecords,
    meta: {
      hasMore,
      nextCursor: hasMore && oldest ? `${oldest.createdAt.toISOString()}|${oldest.id}` : null,
      // Chat history only walks backwards (into older messages), so there is no
      // forward cursor.
      prevCursor: null,
    },
  }
}
