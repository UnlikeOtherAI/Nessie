import type { Prisma } from '@prisma/client'
import type { OutreachBatchListQuery } from '@nessie/schemas'

/**
 * The batches a doorway on another page asks about (docs/standards/outreach.md
 * → "The admin"): those that opened or carried a message in one conversation —
 * its header's "Sent in" line — or that reached one CRM record — its
 * Marketing & messages section. It narrows a team's list and widens nothing:
 * the caller's team scope stays the first condition of the query it joins.
 */
export const outreachBatchDoorwayWhere = (
  query: Pick<OutreachBatchListQuery, 'conversationId' | 'recordId'>,
): Prisma.OutreachBatchWhereInput => {
  if (query.conversationId) return { recipients: { some: { conversationId: query.conversationId } } }
  if (query.recordId) return { recipients: { some: { providerRecordId: query.recordId } } }
  return {}
}
