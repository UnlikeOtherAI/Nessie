import { Prisma, type PrismaClient } from '@prisma/client'
import { TicketWorkThreadEventSchema, type UoaSessionIdentity } from '@nessie/schemas'
import { liveEntitlementsMatchReader, resolveLiveEntitlements } from '@nessie/runtime'
import { loadUnreadReplyCounts, messageInclude, type MessageWithReactions } from '@nessie/team-admin'
import {
  loadAttachmentCounts, mapMessageRecordWithAttachments, projectMessageRecords, soleReaderChannelSelect,
} from './message-record-projection.js'
import type { ThreadMessageRecord } from '../contracts/messaging.js'
import type { MessageDisclosureReadAuthority } from './message-disclosure-read-model.js'

export { loadAttachmentCounts, mapMessageRecord, mapMessageRecordWithAttachments } from './message-record-projection.js'

/**
 * How a message row is loaded, shaped and paged for a reader.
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

/** The existing admitted single-message read, with the history owner's root badge. */
export const readThreadMessageForViewer = async (
  prisma: PrismaClient,
  input: {
    threadId: string
    messageId: string
    viewer: NonNullable<Parameters<typeof mapMessageRecordWithAttachments>[2]>
  } & Pick<MessageDisclosureReadAuthority, 'uoaReadScope' | 'uoaEntitlementsDeps'>,
) => {
  const liveEntitlements = await resolveLiveEntitlements(prisma, {
    organizationId: input.viewer.organizationId, userId: input.viewer.userId,
    uoaIdentity: input.viewer.uoaIdentity, uoaReadScope: input.uoaReadScope,
  }, input.uoaEntitlementsDeps)
  if (!liveEntitlementsMatchReader(liveEntitlements, input.viewer.organizationId,
    input.viewer.userId, input.viewer.teamId)) return null
  const message = await prisma.message.findFirst({
    where: { id: input.messageId, threadId: input.threadId, role: { not: 'system' } },
    include: messageInclude,
  })
  if (!message) return null
  const followRootId = message.rootMessageId ?? message.id
  const [follow, record, unreadReplies] = await Promise.all([
    prisma.messageThreadFollow.findUnique({
      where: { rootMessageId_userId: { rootMessageId: followRootId, userId: input.viewer.userId } },
      select: { rootMessageId: true },
    }),
    mapMessageRecordWithAttachments(prisma, message, { ...input.viewer, liveEntitlements }),
    !message.rootMessageId && message.replyCount > 0
      ? loadUnreadReplyCounts(prisma, [message.id], input.viewer.userId)
      : Promise.resolve(new Map<string, number>()),
  ])
  return { message: { ...record,
    ...(!message.rootMessageId ? { unreadReplyCount: unreadReplies.get(message.id) ?? 0 } : {}) },
    viewerFollowing: follow !== null }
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

  const channel = page.some((row) => row.basisScopes.length > 0)
    ? (await prisma.thread.findUnique({
      where: { id: threadId }, select: { channel: { select: soleReaderChannelSelect } },
    }))?.channel ?? null : null
  return {
    data: await projectMessageRecords(prisma, page.slice().reverse(), {
      channel, organizationId: options.organizationId, teamId: options.teamId,
      userId: options.viewerUserId, uoaIdentity: options.uoaIdentity, attachmentCounts, unreadReplies,
    }),
    meta: {
      hasMore,
      nextCursor: hasMore && oldest ? `${oldest.createdAt.toISOString()}|${oldest.id}` : null,
      // Chat history only walks backwards (into older messages), so there is no
      // forward cursor.
      prevCursor: null,
    },
  }
}
