import { Prisma } from '@prisma/client'
import { TicketWorkThreadEventSchema } from '@nessie/schemas'

import type { PrismaLike } from './agent-conversation-access.js'

/**
 * A message a person sees in the feed: not deleted, and either a role the feed
 * draws or one of the `system` rows it draws anyway (a channel-access notice,
 * a ticket-work event). Internal kickoffs and tombstones are not.
 *
 * One rule, read by the unread counts (`message-unread.ts`), by recency, and by
 * every conversation list and title search
 * (docs/plans/2026-12-17-agent-conversation-organisation.md → "Seen when it
 * first speaks"): a conversation is listed, ordered, searched and counted by
 * what was said in it that somebody can see, so a check that found nothing
 * neither lists nor lifts it. It carries no read state.
 *
 * Stated once, in SQL, so every read of it is served by the partial index
 * `messages_feed_visible_thread_created_idx`. A Prisma JSON filter binds its
 * values and compiles to a semi-join over every message, which the planner
 * cannot match to that index, so there is no Prisma form: a thread read that
 * needs "spoken" asks `spokenThreadIds` for its batch (`readAdmittedInBatches`).
 */

/** The `channelAccess` notices the feed draws although their role is `system`. */
const CHANNEL_ACCESS_NOTICES = ['requested', 'requestClosed', 'granted'] as const

const ticketWorkEventKinds = (): string[] =>
  TicketWorkThreadEventSchema.options.map((option) => option.shape.kind.value)

/**
 * Constants written into the SQL text, not bound: the planner uses the partial
 * index `messages_feed_visible_thread_created_idx` (migration
 * `20261218070000_agent_conversation_sources`) only when the query's predicate
 * names the same literals as the index's. A new kind here needs a new index.
 */
const sqlLiterals = (values: readonly string[]): Prisma.Sql =>
  Prisma.raw(values.map((value) => `'${value.replaceAll("'", "''")}'`).join(','))

/** The feed-visible rule over a `messages` row aliased `alias` (default `m`). */
export const feedVisibleMessageSql = (alias = 'm'): Prisma.Sql => {
  const m = Prisma.raw(alias)
  return Prisma.sql`(
    ${m}.deleted_at IS NULL
    AND (${m}.role <> 'system'
      OR (${m}.metadata ->> 'channelAccess') IN (${sqlLiterals(CHANNEL_ACCESS_NOTICES)})
      OR ((${m}.metadata -> 'ticketWorkEvent') ->> 'kind') IN (${sqlLiterals(ticketWorkEventKinds())}))
  )`
}

/**
 * Which of these threads somebody has said something visible in: one probe of
 * the partial index per thread.
 */
export const spokenThreadIds = async (db: PrismaLike, threadIds: readonly string[]): Promise<Set<string>> => {
  if (threadIds.length === 0) return new Set()
  const rows = await db.$queryRaw<Array<{ id: string }>>(Prisma.sql`
    SELECT t.id::text AS id FROM unnest(${[...new Set(threadIds)]}::uuid[]) AS t(id)
    WHERE EXISTS (SELECT 1 FROM messages m WHERE m.thread_id = t.id AND ${feedVisibleMessageSql('m')})`)
  return new Set(rows.map((row) => row.id))
}

/**
 * The batches `readAdmittedInBatches` reads, in order: each a keyset read and
 * one "spoken" probe, so a read costs at most six statements and looks at no
 * more than 7,500 rows. A reader with more than that many newer silent
 * threads in one arm sees none of the older ones, as the candidate window of
 * 1,000 before it did.
 */
export const SPOKEN_BATCHES: readonly number[] = [500, 2000, 5000]

/**
 * The first `take` rows of an ordered thread read that `admit` keeps, given
 * whether each was spoken in (`spokenThreadIds`). The read goes on in keyset
 * batches after the last row seen, so whether a row is admitted is decided
 * before the limit (a page is whole), and stops after the last of `batches`
 * (default `SPOKEN_BATCHES`) whatever it found. `read(after, take)` must
 * answer rows strictly after `after` in its own order, or the first rows when
 * `after` is null.
 */
export const readAdmittedInBatches = async <Row extends { id: string }>(
  db: PrismaLike,
  input: {
    read: (after: Row | null, take: number) => Promise<Row[]>
    admit: (row: Row, spoken: boolean) => boolean
    take: number
    batches?: readonly number[]
  },
): Promise<Row[]> => {
  const kept: Row[] = []
  let after: Row | null = null
  for (const size of input.batches ?? SPOKEN_BATCHES) {
    const batch = await input.read(after, size)
    const spoken = await spokenThreadIds(db, batch.map((row) => row.id))
    for (const row of batch) {
      if (input.admit(row, spoken.has(row.id))) kept.push(row)
      if (kept.length === input.take) return kept
    }
    if (batch.length < size) return kept
    after = batch[batch.length - 1]!
  }
  return kept
}

/** The keyset clause after `row` for a read ordered by `updatedAt` then `id`, both descending. */
export const afterUpdatedWhere = (row: { id: string; updatedAt: Date } | null): Prisma.ThreadWhereInput =>
  row ? { OR: [{ updatedAt: { lt: row.updatedAt } }, { updatedAt: row.updatedAt, id: { lt: row.id } }] } : {}
