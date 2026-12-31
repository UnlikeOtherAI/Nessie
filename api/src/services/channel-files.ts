import { Prisma, type PrismaClient } from '@prisma/client'
import { canAccessAttachment } from '@nessie/dashboard'
import type { ChannelFileRecord, PaginationMeta } from '@nessie/schemas'

import type { LivePersonDisplayResolver } from '@nessie/team-admin'
import { personAuthorNames } from './message-search.js'
import { toAttachmentRecord } from '../contracts/messaging.js'
import { listReadableChannelThreadIds, type ThreadReader } from './message-read-state.js'

/**
 * The files exchanged in one conversation, newest first: what its Files tab
 * lists.
 *
 * Nothing here decides who may read a file. The room and its threads are
 * admitted by the message route's own question (`listReadableChannelThreadIds`),
 * and every file is then put to `canAccessAttachment`, the predicate the
 * download and thumbnail routes ask, so the list never names a file those
 * routes would refuse. A reply drawn from sources this reader cannot reach is
 * withheld from the feed, and its files are withheld here by the same check.
 */

export type ChannelFilesReader = ThreadReader & {
  isOrganizationAdmin: boolean
  /** The team roles UOA returned at the request's admission. */
  uoaTeamRoles?: Record<string, string>
}

export type ChannelFileCursor = { id: string; sentAt: Date }

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

/** Opaque to the client: the sort key of the last file a page considered. */
export const encodeChannelFileCursor = (cursor: ChannelFileCursor): string =>
  Buffer.from(`${cursor.sentAt.toISOString()}|${cursor.id}`, 'utf8').toString('base64url')

export const decodeChannelFileCursor = (raw: string): ChannelFileCursor | null => {
  const [iso, id, ...rest] = Buffer.from(raw, 'base64url').toString('utf8').split('|')
  if (!iso || !id || rest.length > 0 || !UUID.test(id)) return null
  const sentAt = new Date(iso)
  return Number.isNaN(sentAt.getTime()) ? null : { id, sentAt }
}

/**
 * How many times one request reads on past files it had to withhold. A page
 * is filled when it can be; a conversation whose files are mostly withheld
 * from this reader answers a short page with a cursor instead of an unbounded
 * walk.
 */
const MAX_SCANS = 4

/** How many files are put to the access predicate at once. */
const ACCESS_CONCURRENCY = 8

type Candidate = { id: string; threadId: string; sentAt: Date }

/**
 * One keyset step over the room's files, ordered by when their message was
 * sent. `Attachment.messageId` is an app-enforced pointer with no relation, so
 * this joins on the column; `messages_thread_id_created_at_id_keyset_idx` and
 * the attachment's `message_id` index serve it. `system` rows drive a run and
 * are never in the feed, so their files are not in the list either.
 */
const selectCandidates = (
  prisma: PrismaClient,
  input: { cursor: ChannelFileCursor | null; organizationId: string; take: number; threadIds: string[] },
): Promise<Candidate[]> => prisma.$queryRaw<Candidate[]>(Prisma.sql`
  SELECT a.id, m.thread_id AS "threadId", m.created_at AS "sentAt"
  FROM attachments a
  JOIN messages m ON m.id = a.message_id
  WHERE m.thread_id = ANY(${input.threadIds}::uuid[])
    AND m.deleted_at IS NULL
    AND m.role <> 'system'
    AND a.organization_id = ${input.organizationId}::uuid
    ${input.cursor
      ? Prisma.sql`AND (m.created_at, a.id) < (${input.cursor.sentAt}, ${input.cursor.id}::uuid)`
      : Prisma.empty}
  ORDER BY m.created_at DESC, a.id DESC
  LIMIT ${input.take}
`)

const readableFiles = async (
  prisma: PrismaClient,
  candidates: Candidate[],
  reader: ChannelFilesReader,
): Promise<ChannelFileRecord[]> => {
  const rows = await prisma.attachment.findMany({ where: { id: { in: candidates.map((file) => file.id) } } })
  const rowById = new Map(rows.map((row) => [row.id, row]))
  const files: ChannelFileRecord[] = []
  for (let start = 0; start < candidates.length; start += ACCESS_CONCURRENCY) {
    const group = candidates.slice(start, start + ACCESS_CONCURRENCY)
    const answers = await Promise.all(group.map(async (candidate) => {
      const row = rowById.get(candidate.id)
      if (!row?.messageId) return null
      const allowed = await canAccessAttachment(prisma, row, {
        isOrganizationAdmin: reader.isOrganizationAdmin,
        organizationId: reader.organizationId,
        sourceActor: reader.sourceActor,
        teamId: reader.teamId,
        uoaIdentity: reader.uoaIdentity,
        uoaTeamRoles: reader.uoaTeamRoles,
        userId: reader.userId,
      })
      return allowed
        ? { ...toAttachmentRecord(row), messageId: row.messageId, threadId: candidate.threadId }
        : null
    }))
    for (const file of answers) if (file) files.push(file)
  }
  return files
}

/** Only enrich files that passed both the thread and attachment checks. One directory read per page. */
const withMessageSources = async (
  prisma: PrismaClient,
  files: ChannelFileRecord[],
  { channelId, reader, personDisplays }: ChannelFilesInput,
): Promise<ChannelFileRecord[]> => {
  if (!files.length) return []
  const rows = await prisma.message.findMany({
    where: {
      id: { in: files.map(file => file.messageId) },
      thread: { channelId }, deletedAt: null, role: { not: 'system' },
    },
    select: {
      id: true, threadId: true, userId: true, rootMessageId: true, createdAt: true,
      agent: { select: { name: true } }, thread: { select: { title: true } },
    },
  })
  const byId = new Map(rows.map(row => [row.id, row]))
  const userIds = [...new Set(rows.flatMap(row => row.userId ? [row.userId] : []))]
  const resolve = reader.sourceActor && personAuthorNames(
    prisma, { ...reader, sourceActor: reader.sourceActor }, personDisplays,
  )
  const names = resolve && userIds.length ? await resolve(userIds) : new Map<string, string | null>()
  return files.flatMap(file => {
    const row = byId.get(file.messageId)
    if (!row || row.threadId !== file.threadId) return []
    return [{
      ...file,
      source: {
        authorName: (row.userId ? names.get(row.userId) : row.agent?.name) ?? null,
        threadTitle: row.thread.title,
        sentAt: row.createdAt.toISOString(),
        rootMessageId: row.rootMessageId,
      },
    }]
  })
}

type ChannelFilesInput = {
  channelId: string
  threadId?: string
  cursor: ChannelFileCursor | null
  limit: number
  reader: ChannelFilesReader
  personDisplays?: LivePersonDisplayResolver
}

/** Null when the conversation is not this reader's to open. */
export const listChannelFiles = async (
  prisma: PrismaClient,
  input: ChannelFilesInput,
): Promise<{ data: ChannelFileRecord[]; meta: PaginationMeta } | null> => {
  const readable = await listReadableChannelThreadIds(prisma, input.channelId, input.reader)
  if (!readable) return null
  // Intersect before picking candidates. An unknown or inaccessible thread
  // gives an empty list and can never widen this read to every conversation.
  const requested = input.threadId?.toLowerCase()
  const threadIds = requested ? readable.filter(id => id === requested) : readable

  const files: ChannelFileRecord[] = []
  let cursor = input.cursor
  let hasMore = threadIds.length > 0
  for (let scan = 0; hasMore && files.length < input.limit && scan < MAX_SCANS; scan += 1) {
    const want = input.limit - files.length
    const candidates = await selectCandidates(prisma, {
      cursor, organizationId: input.reader.organizationId, take: want + 1, threadIds,
    })
    hasMore = candidates.length > want
    const considered = candidates.slice(0, want)
    const last = considered.at(-1)
    if (!last) break
    files.push(...await readableFiles(prisma, considered, input.reader))
    cursor = { id: last.id, sentAt: last.sentAt }
  }

  return {
    data: await withMessageSources(prisma, files, input),
    // Forward only: each file is judged for this reader, so there is no row
    // from which the page before could be found.
    meta: { hasMore, nextCursor: hasMore && cursor ? encodeChannelFileCursor(cursor) : null, prevCursor: null },
  }
}
