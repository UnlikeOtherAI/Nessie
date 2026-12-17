import { Prisma } from '@prisma/client'
import { TicketWorkThreadEventSchema } from '@nessie/schemas'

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
 * Stated once in SQL and once as a Prisma filter;
 * `test/feed-visible-message-db.test.ts` holds the two to one answer.
 */

/** The `channelAccess` notices the feed draws although their role is `system`. */
const CHANNEL_ACCESS_NOTICES = ['requested', 'requestClosed', 'granted'] as const

const ticketWorkEventKinds = (): string[] =>
  TicketWorkThreadEventSchema.options.map((option) => option.shape.kind.value)

/**
 * Constants written into the SQL text, not bound: the planner uses the partial
 * index `messages_feed_visible_thread_created_idx` (migration
 * `20261218050000_agent_conversation_sources`) only when the query's predicate
 * names the same literals as the index's. A new kind here needs a new index.
 */
const sqlLiterals = (values: readonly string[]): Prisma.Sql =>
  Prisma.raw(values.map((value) => `'${value.replaceAll("'", "''")}'`).join(','))

/** `feedVisibleMessageWhere` over a `messages` row aliased `alias` (default `m`). */
export const feedVisibleMessageSql = (alias = 'm'): Prisma.Sql => {
  const m = Prisma.raw(alias)
  return Prisma.sql`(
    ${m}.deleted_at IS NULL
    AND (${m}.role <> 'system'
      OR (${m}.metadata ->> 'channelAccess') IN (${sqlLiterals(CHANNEL_ACCESS_NOTICES)})
      OR ((${m}.metadata -> 'ticketWorkEvent') ->> 'kind') IN (${sqlLiterals(ticketWorkEventKinds())}))
  )`
}

/** `feedVisibleMessageSql` as a Prisma message filter. */
export const feedVisibleMessageWhere = (): Prisma.MessageWhereInput => ({
  deletedAt: null,
  OR: [
    { role: { not: 'system' } },
    ...CHANNEL_ACCESS_NOTICES.map((notice) => ({ metadata: { path: ['channelAccess'], equals: notice } })),
    ...ticketWorkEventKinds().map((kind) => ({ metadata: { path: ['ticketWorkEvent', 'kind'], equals: kind } })),
  ],
})

/** A thread somebody has said something visible in. */
export const spokenThreadWhere = (): Prisma.ThreadWhereInput => ({ messages: { some: feedVisibleMessageWhere() } })
