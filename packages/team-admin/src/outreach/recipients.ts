import type { Prisma } from '@prisma/client'
import type { OutreachRecipientPage, OutreachRecipientQuery } from '@nessie/schemas'

import type { OutreachDb, OutreachTeamScope } from './errors.js'
import { loadOutreachBatch } from './rows.js'
import { outreachRecipientView } from './view.js'

/**
 * Who a batch went to, a page at a time, each row naming its conversation and
 * CRM record. The one read behind Clients › Outreach, the paired-agent MCP
 * tool, `clients_outreach_manage` and an agent's `clients_outreach_read`.
 */
export const listOutreachBatchRecipients = async (
  db: OutreachDb, scope: OutreachTeamScope, id: string, query: OutreachRecipientQuery,
): Promise<OutreachRecipientPage> => {
  const batch = await loadOutreachBatch(db, scope, id)
  const where: Prisma.OutreachRecipientWhereInput = {
    batchId: batch.id,
    ...(query.state ? { state: query.state } : {}),
    ...(query.q ? { OR: [{ address: { contains: query.q, mode: 'insensitive' } },
      { name: { contains: query.q, mode: 'insensitive' } }] } : {}),
  }
  const rows = await db.outreachRecipient.findMany({
    where, orderBy: [{ createdAt: 'asc' }, { id: 'asc' }], take: query.limit + 1,
    ...(query.cursor ? { cursor: { id: query.cursor }, skip: 1 } : {}),
  })
  const page = rows.slice(0, query.limit)
  const more = rows.length > query.limit
  return { meta: { hasMore: more, nextCursor: more ? page.at(-1)!.id : null, prevCursor: null },
    rows: page.map(outreachRecipientView) }
}
