import { Prisma, type PrismaClient } from '@prisma/client'
import {
  FOLDER_SYNC_CHANGES_PAGE_SIZE,
  FOLDER_SYNC_JOURNAL_KINDS,
  FOLDER_SYNC_RETENTION_DAYS,
  FOLDER_SYNC_SPACE_JOURNAL_KINDS,
  type FolderSyncJournalKind,
  type JournalRow,
} from '@nessie/schemas'

/**
 * The Documents change journal (`knowledge_change_journal`): one row per
 * canonical write, inserted inside the writer's own transaction, so a sync
 * client can follow every tree and content change of a space with one cursor.
 *
 * **Ordering.** `recordKnowledgeChanges` takes
 * `pg_advisory_xact_lock(hashtext(spaceId), hashtext('knowledge_change_journal'))`
 * immediately before the INSERT and holds it to COMMIT. Writers in one space
 * therefore allocate `seq` and commit in the same order, and a reader that has
 * seen `seq = n` in a space will never later find a committed row below `n`
 * there. Across spaces nothing is ordered, so readers keep one cursor per space.
 * The lock must be the transaction's **last**: every writer records its row
 * after its own page/tree locks and any work that could take another lock, and
 * returns. Taking a lock after it could deadlock against a writer that holds
 * that lock and waits here.
 *
 * **Wake-up.** Each insert sends one `pg_notify` on `KNOWLEDGE_CHANGE_CHANNEL`
 * per space, delivered at commit. It is a new channel no older build listens
 * on, so it is inert to the build a deploy replaces; the row is the truth and a
 * missed notification only delays a reader until its next poll.
 *
 * **Retention.** `pruneKnowledgeChanges` deletes rows older than the retention
 * window and raises the floor (`knowledge_change_journal_floor`) to the highest
 * `seq` it removed. A cursor below the floor may have missed rows and is
 * expired; the client takes a snapshot instead.
 */

export const KNOWLEDGE_CHANGE_CHANNEL = 'nessie_knowledge_change'

/** Who made a change. `executorId` is set when a folder-sync write made it. */
export type KnowledgeChangeActor = {
  type: 'user' | 'agent' | 'system'
  id: string
  executorId?: string | null
}

/** The actor for writes no caller attributes (a migration, a service path). */
export const SYSTEM_KNOWLEDGE_CHANGE_ACTOR: KnowledgeChangeActor = { type: 'system', id: 'system' }

/** The actor of a write that carries a version author. */
export const knowledgeChangeAuthor = (
  authorType: string,
  authorId: string,
  executorId?: string | null,
): KnowledgeChangeActor => ({
  type: authorType === 'agent' ? 'agent' : 'user',
  id: authorId,
  executorId: executorId ?? null,
})

export type KnowledgeChangeInput = {
  organizationId: string
  /** The page's space after the change: a cross-space move names the destination. */
  spaceId: string
  kind: FolderSyncJournalKind
  /** Null exactly for the space-wide kinds. */
  pageId?: string | null
  versionId?: string | null
  /** The page's revision after the change. */
  revision?: number | null
  parentPageId?: string | null
  title?: string | null
  actor: KnowledgeChangeActor
}

export type KnowledgeChangeRecord = {
  seq: bigint
  organizationId: string
  spaceId: string
  pageId: string | null
  kind: FolderSyncJournalKind
  versionId: string | null
  revision: number | null
  parentPageId: string | null
  title: string | null
  actorType: KnowledgeChangeActor['type']
  actorId: string
  actorExecutorId: string | null
  createdAt: Date
}

/** The notification each insert sends, at commit. */
export type KnowledgeChangeNotification = { organizationId: string; spaceId: string; seq: string }

const KINDS: ReadonlySet<string> = new Set(FOLDER_SYNC_JOURNAL_KINDS)
const SPACE_WIDE_KINDS: ReadonlySet<string> = new Set(FOLDER_SYNC_SPACE_JOURNAL_KINDS)
const ACTOR_TYPES: ReadonlySet<string> = new Set(['user', 'agent', 'system'])
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i
const SEQ = /^(0|[1-9]\d{0,18})$/

const assertChange = (change: KnowledgeChangeInput): void => {
  if (!KINDS.has(change.kind)) throw new Error(`Unknown knowledge change kind: ${change.kind}`)
  const spaceWide = SPACE_WIDE_KINDS.has(change.kind)
  if (spaceWide !== (change.pageId == null)) {
    throw new Error(`A ${change.kind} change ${spaceWide ? 'names no page' : 'names its page'}`)
  }
  if (change.kind === 'version_created' && (change.versionId == null || change.revision == null)) {
    throw new Error('A version_created change names the version and the revision it made')
  }
  if (!ACTOR_TYPES.has(change.actor.type) || change.actor.id.length === 0) {
    throw new Error('A knowledge change names its actor')
  }
}

/**
 * Journal one canonical write, in the writer's transaction, as its last lock.
 * See the module comment for the ordering contract.
 */
export const recordKnowledgeChange = async (
  tx: Prisma.TransactionClient,
  change: KnowledgeChangeInput,
): Promise<bigint> => {
  const [seq] = await recordKnowledgeChanges(tx, [change])
  return seq as bigint
}

/**
 * Journal several rows written by one operation (a copied subtree, the
 * agent-core migration). Spaces are locked in id order so two such
 * transactions can never wait on each other's journal lock.
 */
export const recordKnowledgeChanges = async (
  tx: Prisma.TransactionClient,
  changes: readonly KnowledgeChangeInput[],
): Promise<bigint[]> => {
  if (changes.length === 0) return []
  changes.forEach(assertChange)
  const spaceIds = [...new Set(changes.map((change) => change.spaceId))].sort()
  for (const spaceId of spaceIds) {
    await tx.$executeRaw(Prisma.sql`
      SELECT pg_advisory_xact_lock(hashtext(${spaceId}), hashtext('knowledge_change_journal'))
    `)
  }
  const values = changes.map((change) => Prisma.sql`(
    ${change.organizationId}::uuid, ${change.spaceId}::uuid, ${change.pageId ?? null}::uuid,
    ${change.kind}, ${change.versionId ?? null}::uuid, ${change.revision ?? null}::integer,
    ${change.parentPageId ?? null}::uuid, ${change.title ?? null}, ${change.actor.type},
    ${change.actor.id}, ${change.actor.executorId ?? null}::uuid
  )`)
  const inserted = await tx.$queryRaw<Array<{ seq: bigint; organizationId: string; spaceId: string }>>(Prisma.sql`
    INSERT INTO knowledge_change_journal (
      organization_id, space_id, page_id, kind, version_id, revision,
      parent_page_id, title, actor_type, actor_id, actor_executor_id
    ) VALUES ${Prisma.join(values)}
    RETURNING seq, organization_id::text AS "organizationId", space_id::text AS "spaceId"
  `)
  const newest = new Map<string, KnowledgeChangeNotification>()
  for (const row of inserted) {
    const current = newest.get(row.spaceId)
    if (!current || BigInt(current.seq) < row.seq) {
      newest.set(row.spaceId, { organizationId: row.organizationId, spaceId: row.spaceId, seq: row.seq.toString() })
    }
  }
  for (const notification of newest.values()) {
    await tx.$executeRaw(Prisma.sql`
      SELECT pg_notify(${KNOWLEDGE_CHANGE_CHANNEL}, ${JSON.stringify(notification)})
    `)
  }
  return inserted.map((row) => row.seq)
}

/** Strict read of a notification; anything else on the channel is ignored. */
export const parseKnowledgeChangeNotification = (payload: string): KnowledgeChangeNotification | null => {
  let value: unknown
  try { value = JSON.parse(payload) } catch { return null }
  if (!value || typeof value !== 'object' || Array.isArray(value)) return null
  const { organizationId, spaceId, seq } = value as Record<string, unknown>
  if (typeof organizationId !== 'string' || !UUID.test(organizationId)
    || typeof spaceId !== 'string' || !UUID.test(spaceId)
    || typeof seq !== 'string' || !SEQ.test(seq)) return null
  return { organizationId, spaceId, seq }
}

type JournalClient = PrismaClient | Prisma.TransactionClient

/**
 * The retention window's start: rows created before it may be pruned. The
 * window is the archived-bytes window plus a margin, both from
 * `FOLDER_SYNC_RETENTION_DAYS`, because the folder-sync purge reads the
 * `page_archived` rows (`folderSyncArchivedBytesCutoff`).
 */
export const knowledgeChangeRetentionCutoff = (now: Date = new Date()): Date =>
  new Date(now.getTime() - FOLDER_SYNC_RETENTION_DAYS.journal * 24 * 60 * 60 * 1000)

/** The highest `seq` ever pruned; 0 when nothing has been. */
export const readKnowledgeChangeFloor = async (client: JournalClient): Promise<bigint> => {
  const floor = await client.systemCursor.findUnique({
    where: {
      namespace_scopeKey: {
        namespace: 'knowledge_change_journal_floor',
        scopeKey: 'global',
      },
    },
    select: { valueBigInt: true },
  })
  return floor?.valueBigInt ?? 0n
}

/** A cursor below the floor may have missed pruned rows: snapshot that space. */
export const knowledgeChangeCursorExpired = (cursor: bigint, floor: bigint): boolean => cursor < floor

/**
 * Cursors a snapshot hands out, read **before** it lists anything: per space,
 * the newest committed `seq` there, never below the floor. A later write in
 * the space takes the journal lock after this read and gets a larger `seq`,
 * so pulling changes from these replays everything the listing could miss.
 * (A cursor taken from another space's rows would not be safe: across spaces
 * `seq` order is not commit order.)
 */
export const readKnowledgeChangeCursors = async (
  client: JournalClient,
  input: { organizationId: string; spaceIds: readonly string[] },
): Promise<Record<string, bigint>> => {
  const floor = await readKnowledgeChangeFloor(client)
  const cursors: Record<string, bigint> = Object.fromEntries(input.spaceIds.map((id) => [id, floor]))
  if (input.spaceIds.length === 0) return cursors
  const heads = await client.knowledgeChangeJournal.groupBy({
    by: ['spaceId'],
    where: { organizationId: input.organizationId, spaceId: { in: [...input.spaceIds] } },
    _max: { seq: true },
  })
  for (const head of heads) {
    const seq = head._max.seq ?? 0n
    if (seq > floor) cursors[head.spaceId] = seq
  }
  return cursors
}

export type ReadKnowledgeChangesInput = {
  organizationId: string
  spaceId: string
  afterSeq: bigint
  /** At most `FOLDER_SYNC_CHANGES_PAGE_SIZE`. */
  limit?: number
}

export type KnowledgeChangesPage = {
  rows: KnowledgeChangeRecord[]
  /** More rows follow the last one returned. */
  hasMore: boolean
  /** The cursor is below the retention floor; no rows are returned. */
  cursorExpired: boolean
}

/** One space's rows after a cursor, in `seq` (commit) order. */
export const readKnowledgeChanges = async (
  client: JournalClient,
  input: ReadKnowledgeChangesInput,
): Promise<KnowledgeChangesPage> => {
  if (knowledgeChangeCursorExpired(input.afterSeq, await readKnowledgeChangeFloor(client))) {
    return { rows: [], hasMore: false, cursorExpired: true }
  }
  const limit = Math.max(1, Math.min(input.limit ?? FOLDER_SYNC_CHANGES_PAGE_SIZE, FOLDER_SYNC_CHANGES_PAGE_SIZE))
  const rows = await client.knowledgeChangeJournal.findMany({
    where: { organizationId: input.organizationId, spaceId: input.spaceId, seq: { gt: input.afterSeq } },
    orderBy: { seq: 'asc' },
    take: limit + 1,
  })
  return {
    rows: rows.slice(0, limit) as KnowledgeChangeRecord[],
    hasMore: rows.length > limit,
    cursorExpired: false,
  }
}

/**
 * The kinds about one page that a document's history lists beside its
 * versions (`page-history.ts`). A save is not among them: the version itself
 * says who saved it and is kept for as long as the document exists, where a
 * `version_created` row outlives the version it named only until the prune.
 */
export const KNOWLEDGE_PAGE_HISTORY_KINDS = ['page_renamed', 'page_moved', 'page_archived', 'page_restored', 'page_published'] as const

/**
 * Where a document's history stopped: the time of the last change shown, and
 * whether that was a version (`v`) or a journal row (`j`, with its `seq`). A
 * version sorts before a journal row of the same time.
 */
export type KnowledgePageChangesPosition = { at: Date; seq: bigint; source: 'j' | 'v' }

/**
 * One page's rows of the history kinds, newest first, as the journal can
 * still answer them: nothing created before `since` is returned, whether or
 * not the prune has reached it yet, so a reader is never told more than the
 * retention window promises. `before` continues after the last change shown,
 * so a page never repeats one and never skips the row after it.
 */
export const readKnowledgePageChanges = async (
  client: JournalClient,
  input: { organizationId: string; pageId: string; since: Date; limit: number; before?: KnowledgePageChangesPosition },
): Promise<KnowledgeChangeRecord[]> => client.knowledgeChangeJournal.findMany({
  where: {
    organizationId: input.organizationId,
    pageId: input.pageId,
    kind: { in: [...KNOWLEDGE_PAGE_HISTORY_KINDS] },
    AND: [
      { createdAt: { gte: input.since } },
      // After a version, a journal row of the same time still follows it.
      ...(input.before ? [input.before.source === 'v'
        ? { createdAt: { lte: input.before.at } }
        : { OR: [
          { createdAt: { lt: input.before.at } },
          { createdAt: input.before.at, seq: { lt: input.before.seq } },
        ] }]
        : []),
    ],
  },
  orderBy: [{ createdAt: 'desc' }, { seq: 'desc' }],
  take: input.limit,
}) as Promise<KnowledgeChangeRecord[]>

/**
 * Delete rows created before `olderThan` and raise the floor to the highest
 * `seq` removed, in one transaction. Rows are removed as a `seq` prefix (every
 * row at or below the cut), so the floor states exactly what is gone. The
 * caller runs it under a sweep lock; two overlapping runs are still safe.
 */
export const pruneKnowledgeChanges = async (
  prisma: PrismaClient,
  olderThan: Date,
): Promise<{ deleted: number; floorSeq: bigint }> =>
  prisma.$transaction((tx) => pruneKnowledgeChangesInTransaction(tx, olderThan))

/** `pruneKnowledgeChanges` inside a caller's transaction. */
export const pruneKnowledgeChangesInTransaction = async (
  tx: Prisma.TransactionClient,
  olderThan: Date,
): Promise<{ deleted: number; floorSeq: bigint }> => {
  const cut = await tx.knowledgeChangeJournal.aggregate({
    where: { createdAt: { lt: olderThan } },
    _max: { seq: true },
  })
  const cutSeq = cut._max.seq
  if (cutSeq === null) return { deleted: 0, floorSeq: await readKnowledgeChangeFloor(tx) }
  const [floor] = await tx.$queryRaw<Array<{ floorSeq: bigint }>>(Prisma.sql`
    INSERT INTO system_cursors (namespace, scope_key, value_bigint, updated_at)
    VALUES ('knowledge_change_journal_floor', 'global', ${cutSeq}, now())
    ON CONFLICT (namespace, scope_key) DO UPDATE
      SET value_bigint = GREATEST(COALESCE(system_cursors.value_bigint, 0), EXCLUDED.value_bigint),
          updated_at = now()
    RETURNING value_bigint AS "floorSeq"
  `)
  const deleted = await tx.knowledgeChangeJournal.deleteMany({ where: { seq: { lte: cutSeq } } })
  return { deleted: deleted.count, floorSeq: floor?.floorSeq ?? cutSeq }
}

/**
 * A row as the daemon receives it. The actor is withheld except
 * `actorExecutorId`, the writer's echo key.
 */
export const knowledgeChangeToJournalRow = (row: KnowledgeChangeRecord): JournalRow => ({
  seq: row.seq.toString(),
  spaceId: row.spaceId,
  pageId: row.pageId,
  kind: row.kind,
  versionId: row.versionId,
  revision: row.revision,
  parentPageId: row.parentPageId,
  title: row.title,
  actorExecutorId: row.actorExecutorId,
  createdAt: row.createdAt.toISOString(),
})
