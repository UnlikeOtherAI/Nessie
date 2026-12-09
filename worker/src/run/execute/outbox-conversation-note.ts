import {
  OutboxSendBackMessageMetadataSchema,
  readOutboxRequestRef,
} from '@nessie/schemas'

export type OutboxBatchCounts = {
  toReview: number
  withAgent: number
  scheduled: number
}

type OutboxGroupByDb = {
  outboxItem?: {
    groupBy?: (args: {
      by: readonly ['requestId', 'status']
      where: { organizationId: string; requestId: { in: string[] } }
      _count: { _all: true }
    }) => Promise<Array<{ requestId: string | null; status: string; _count: { _all: number } }>>
  }
}

export const readOutboxSendBack = (metadata: unknown) => {
  const parsed = OutboxSendBackMessageMetadataSchema.shape.outboxSendBack.safeParse(
    (metadata as { outboxSendBack?: unknown } | null | undefined)?.outboxSendBack,
  )
  return parsed.success ? parsed.data : null
}

/**
 * Live status counts for each Outbox batch referenced by a send-back turn, so
 * the agent knows immediately whether sibling drafts remain in `to_review` or
 * `scheduled` even before loading `clients_outbox_read`.
 */
export const loadOutboxSendBackCounts = async (
  prisma: unknown,
  organizationId: string,
  messages: ReadonlyArray<{ metadata?: unknown }>,
): Promise<Map<string, OutboxBatchCounts>> => {
  const requestIds = [...new Set(messages.flatMap((message) => {
    const sentBack = readOutboxSendBack(message.metadata)
    return sentBack ? [sentBack.requestId] : []
  }))]
  const groupBy = (prisma as OutboxGroupByDb | null | undefined)?.outboxItem?.groupBy
  if (requestIds.length === 0 || typeof groupBy !== 'function') return new Map()
  const rows = await groupBy({
    by: ['requestId', 'status'],
    where: { organizationId, requestId: { in: requestIds } },
    _count: { _all: true },
  })
  const counts = new Map<string, OutboxBatchCounts>()
  for (const row of rows) {
    if (!row.requestId) continue
    const entry = counts.get(row.requestId) ?? { toReview: 0, withAgent: 0, scheduled: 0 }
    if (row.status === 'to_review') entry.toReview += row._count._all
    else if (row.status === 'with_agent') entry.withAgent += row._count._all
    else if (row.status === 'scheduled') entry.scheduled += row._count._all
    counts.set(row.requestId, entry)
  }
  return counts
}

/**
 * Structured Outbox context rendered onto request-card and send-back turns
 * (docs/standards/clients-outbox.md → "Sending back"). Carries only exact
 * server-owned IDs and batch counts plus uniform handling instructions.
 */
export const outboxConversationNote = (
  metadata: unknown,
  batchCounts?: ReadonlyMap<string, OutboxBatchCounts>,
): string | null => {
  const requestId = readOutboxRequestRef(metadata)
  if (requestId) {
    return `Outbox batch requestId=${requestId}. Read drafts in this batch with clients_outbox_read `
      + `(requestId="${requestId}", view="to_review" or "with_agent") and revise editable drafts with `
      + 'clients_message_revise (pass expectedRevision for to_review items).'
  }
  const sentBack = readOutboxSendBack(metadata)
  if (!sentBack) return null
  const counts = batchCounts?.get(sentBack.requestId)
  const countsText = counts
    ? ` (batch status: ${counts.withAgent} with_agent, ${counts.toReview} waiting in to_review`
      + `${counts.scheduled > 0 ? `, ${counts.scheduled} scheduled` : ''})`
    : ''
  return [
    `Outbox feedback on batch requestId=${sentBack.requestId}, returned itemIds=${JSON.stringify(sentBack.itemIds)}${countsText}.`,
    `1. Read the returned draft(s) with clients_outbox_read (view="with_agent", requestId="${sentBack.requestId}") and rewrite them with clients_message_revise.`,
    '2. Check whether this feedback teaches a general procedural or structural rule for outreach content '
      + '(such as structure, opening, length, tone, pricing/offer, claims, addressing, or matching pictures '
      + 'and examples to the recipient\'s trade) rather than a one-off change for this single recipient. '
      + 'When it does: save that reusable rule (with memory_save kind="procedure" when available, and in your '
      + 'working record documents if you keep one), read the batch\'s other unsent drafts with clients_outbox_read '
      + `(view="to_review", requestId="${sentBack.requestId}", paging nextCursor), and revise every other draft `
      + 'in the batch where that rule applies using clients_message_revise with itemId and expectedRevision.',
    '3. Whenever the reviewer asks to check or recheck the other messages or the rest of the batch '
      + '(for example "check all the other"), even if only one draft was marked with_agent, read every remaining '
      + `to_review draft in requestId="${sentBack.requestId}" across all pages, recheck each one against the feedback, `
      + 'and revise every draft that needs changes using clients_message_revise with itemId and expectedRevision '
      + '(mentioning any scheduled drafts a person would need to unschedule first).',
  ].join('\n')
}
