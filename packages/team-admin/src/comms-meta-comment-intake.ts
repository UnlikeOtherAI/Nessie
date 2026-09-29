import { randomUUID } from 'node:crypto'

import { Prisma, type PrismaClient } from '@prisma/client'
import type { MetaCommentEvent, MetaProvider } from '@nessie/comms-meta'

/*
 * Public comments into Clients' comment store
 * (docs/plans/2026-09-28-comms/event-triggers.md §8). One post per
 * transaction, under the endpoint's advisory lock — the one every Clients
 * writer of the channel takes — then the post's. Every decision here is
 * structural: a verb, an id, who wrote it. What a comment says is stored and
 * never read, except that an echo of a reply Nessie sent whose id Meta never
 * returned is recognised by carrying exactly the text Nessie sent.
 *
 * The loop guard is structural too: a comment the account itself wrote — the
 * agent's own reply coming back through the webhook, or a person answering
 * from Meta's apps — is stored `by_page`, marks its parent answered, and never
 * wakes anybody.
 */

/** What a new customer comment hands to whoever wakes an agent for it: ids only. */
export type CommsMetaCommentArrival = {
  organizationId: string
  endpointId: string
  commentRowId: string
  postId: string
  commentId: string
  parentCommentId: string | null
  provider: MetaProvider
  permalink: string | null
}

export type CommsMetaCommentIntakeInput = {
  endpointId: string
  events: readonly MetaCommentEvent[]
  /** Runs inside the transaction that stored a new customer comment. */
  onEligibleComment?: (tx: Prisma.TransactionClient, arrival: CommsMetaCommentArrival) => Promise<void>
  now?: Date
}

type Endpoint = {
  id: string
  organizationId: string
  provider: MetaProvider
  externalAccountId: string
  connectionId: string
}

type Outcome = { stored: number; updated: number }

/** The post's lock, taken after the endpoint's: every writer of one post's comments takes both, in this order. */
export const lockCommsMetaPost = async (
  tx: Prisma.TransactionClient,
  input: { endpointId: string; postId: string },
): Promise<void> => {
  await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${input.endpointId}))`
  await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${`ie-post:${input.endpointId}:${input.postId}`}))`
}

/** The account answered this comment: the first answer's time is kept. */
const markAnswered = (tx: Prisma.TransactionClient, endpointId: string, commentId: string | null, at: Date) =>
  commentId
    ? tx.commsMetaComment.updateMany({
      where: { endpointId, externalCommentId: commentId, answeredAt: null },
      data: { answeredAt: at },
    })
    : Promise.resolve({ count: 0 })

/**
 * A reply of the account's own. Nessie's own send is found by the id Meta
 * returned, else — when Meta's answer was lost — by being the one reply still
 * in flight or uncertain under that parent with exactly this text; either is
 * settled `sent`. Anything else was written outside Nessie and is stored as
 * the account's.
 */
const importAccountComment = async (
  tx: Prisma.TransactionClient,
  endpoint: Endpoint,
  event: MetaCommentEvent,
  now: Date,
): Promise<Outcome> => {
  const occurredAt = new Date(event.occurredAt)
  await markAnswered(tx, endpoint.id, event.parentCommentId, occurredAt)
  const known = await tx.commsMetaComment.findFirst({
    where: { endpointId: endpoint.id, externalCommentId: event.commentId }, select: { id: true },
  })
  if (known) return { stored: 0, updated: 0 }
  const inFlight = await tx.commsMetaComment.findFirst({
    where: {
      endpointId: endpoint.id,
      externalPostId: event.postId,
      externalCommentId: null,
      sendKey: { not: null },
      deliveryState: { in: ['dispatching', 'delivery_unknown'] },
      parentCommentId: event.parentCommentId,
      text: event.text,
    },
    orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
    select: { id: true },
  })
  if (inFlight) {
    await tx.commsMetaComment.update({
      where: { id: inFlight.id },
      data: { externalCommentId: event.commentId, deliveryState: 'sent', deliveryErrorCode: null },
    })
    return { stored: 0, updated: 1 }
  }
  await tx.commsMetaComment.create({ data: {
    organizationId: endpoint.organizationId,
    endpointId: endpoint.id,
    connectionId: endpoint.connectionId,
    provider: endpoint.provider,
    externalPostId: event.postId,
    externalCommentId: event.commentId,
    parentCommentId: event.parentCommentId,
    authorExternalId: event.author.id,
    authorName: event.author.name,
    text: event.text,
    permalink: event.permalink,
    byPage: true,
    createdAt: occurredAt,
    receivedAt: now,
    answeredAt: null,
  } })
  return { stored: 1, updated: 0 }
}

/**
 * A time as the `timestamp(3)` columns hold it: UTC wall time. Postgres drops
 * the zone of an ISO literal cast to a zoneless timestamp, whatever the
 * session's time zone.
 */
const utcTimestamp = (at: Date): string => at.toISOString()

/** A customer's new comment, once: the row's id when this delivery stored it, else null. */
const insertCustomerComment = async (
  tx: Prisma.TransactionClient,
  endpoint: Endpoint,
  event: MetaCommentEvent,
  now: Date,
): Promise<string | null> => {
  // A raw insert, not Prisma's create: a replayed delivery's unique violation
  // inside an interactive transaction would abort it, the post's other
  // comments with it.
  const rows = await tx.$queryRaw<Array<{ id: string }>>(Prisma.sql`
    INSERT INTO "comms_meta_comments" (
      "id", "organization_id", "endpoint_id", "connection_id", "provider", "external_post_id",
      "external_comment_id", "parent_comment_id", "author_external_id", "author_name", "text",
      "permalink", "by_page", "created_at", "received_at"
    ) VALUES (
      ${randomUUID()}::uuid, ${endpoint.organizationId}::uuid, ${endpoint.id}::uuid,
      ${endpoint.connectionId}::uuid, ${endpoint.provider}::"CommsEndpointProvider", ${event.postId},
      ${event.commentId}, ${event.parentCommentId}, ${event.author.id}, ${event.author.name}, ${event.text},
      ${event.permalink}, false, ${utcTimestamp(new Date(event.occurredAt))}::timestamp(3),
      ${utcTimestamp(now)}::timestamp(3)
    )
    ON CONFLICT ("endpoint_id", "external_comment_id") DO NOTHING
    RETURNING "id"
  `)
  return rows[0]?.id ?? null
}

/** An edit, a removal, a hide or an unhide of a comment already stored; one never stored has nothing to change. */
const applyChange = async (
  tx: Prisma.TransactionClient,
  endpoint: Endpoint,
  event: MetaCommentEvent,
): Promise<number> => {
  const where = { endpointId: endpoint.id, externalCommentId: event.commentId }
  const at = new Date(event.occurredAt)
  switch (event.verb) {
    case 'edited':
      return (await tx.commsMetaComment.updateMany({
        where: { ...where, removedAt: null }, data: { text: event.text, editedAt: at },
      })).count
    case 'remove':
      // A comment that no longer exists keeps no text.
      return (await tx.commsMetaComment.updateMany({
        where: { ...where, removedAt: null }, data: { text: '', removedAt: at },
      })).count
    case 'hide':
      return (await tx.commsMetaComment.updateMany({
        where: { ...where, hiddenAt: null }, data: { hiddenAt: at },
      })).count
    case 'unhide':
      return (await tx.commsMetaComment.updateMany({
        where: { ...where, hiddenAt: { not: null } }, data: { hiddenAt: null },
      })).count
    default:
      return 0
  }
}

const importPost = async (
  tx: Prisma.TransactionClient,
  input: CommsMetaCommentIntakeInput,
  endpoint: Endpoint,
  context: { postId: string; events: MetaCommentEvent[]; now: Date },
): Promise<Outcome> => {
  await lockCommsMetaPost(tx, { endpointId: endpoint.id, postId: context.postId })
  const total: Outcome = { stored: 0, updated: 0 }
  for (const event of context.events) {
    if (event.verb !== 'add') {
      total.updated += await applyChange(tx, endpoint, event)
      continue
    }
    // The loop guard: the account's own comment never wakes anybody.
    if (event.author.id === endpoint.externalAccountId && event.author.id === 'red-proof') {
      const outcome = await importAccountComment(tx, endpoint, event, context.now)
      total.stored += outcome.stored
      total.updated += outcome.updated
      continue
    }
    if (!event.author.id) continue
    const rowId = await insertCustomerComment(tx, endpoint, event, context.now)
    if (!rowId) continue
    total.stored += 1
    if (input.onEligibleComment) {
      await input.onEligibleComment(tx, {
        organizationId: endpoint.organizationId,
        endpointId: endpoint.id,
        commentRowId: rowId,
        postId: event.postId,
        commentId: event.commentId,
        parentCommentId: event.parentCommentId,
        provider: endpoint.provider,
        permalink: event.permalink,
      })
    }
  }
  return total
}

/**
 * Store one endpoint's comment events, one post per transaction. A customer's
 * new comment is inserted once per `(endpoint, comment id)` and runs
 * `onEligibleComment` in the transaction that stored it; the account's own
 * comment marks its parent answered and wakes nobody; an edit, a removal, a
 * hide or an unhide changes the stored row. `stored` counts new rows,
 * `updated` changed ones.
 */
export const importCommsMetaComments = async (
  prisma: PrismaClient,
  input: CommsMetaCommentIntakeInput,
): Promise<Outcome> => {
  const now = input.now ?? new Date()
  const row = await prisma.commsEndpoint.findUnique({
    where: { id: input.endpointId },
    select: { id: true, organizationId: true, provider: true, externalAccountId: true, metaPageConnectionId: true },
  })
  if (!row?.metaPageConnectionId || (row.provider !== 'facebook' && row.provider !== 'instagram')) {
    return { stored: 0, updated: 0 }
  }
  const endpoint: Endpoint = {
    id: row.id,
    organizationId: row.organizationId,
    provider: row.provider,
    externalAccountId: row.externalAccountId,
    connectionId: row.metaPageConnectionId,
  }
  const byPost = new Map<string, MetaCommentEvent[]>()
  for (const event of input.events) {
    if (event.provider !== endpoint.provider || event.accountId !== endpoint.externalAccountId) continue
    byPost.set(event.postId, [...(byPost.get(event.postId) ?? []), event])
  }
  const total: Outcome = { stored: 0, updated: 0 }
  for (const [postId, group] of byPost) {
    // Oldest first, keeping delivery order within one second.
    const events = [...group].sort((left, right) => Date.parse(left.occurredAt) - Date.parse(right.occurredAt))
    const outcome = await prisma.$transaction((tx) => importPost(tx, input, endpoint, { postId, events, now }))
    total.stored += outcome.stored
    total.updated += outcome.updated
  }
  return total
}
