import { Prisma, type PrismaClient } from '@prisma/client'
import { verifyAuditChain } from '@nessie/db'

import { auditLogProjectionWhere } from './audit-log-projection.js'
import { getAuditLogEntry } from './audit.js'

/**
 * Verify integrity, answered for one team's reader.
 *
 * The hash chain is the organisation's: its links cross teams, so only a walk of
 * the whole of it proves anything. What the answer says is another matter. Both
 * counts are of the entries this team's log holds, and the entry a break was
 * found in is named only when that log holds it. A break with no `id` is in an
 * entry the reader cannot open.
 */
export const verifyAuditTrail = async (
  prisma: PrismaClient,
  organizationId: string,
  selectedTeamId: string,
) => {
  const chain = await verifyAuditChain(prisma, organizationId)
  const where = auditLogProjectionWhere({ organizationId, selectedTeamId })
  const count = async (condition: Prisma.Sql): Promise<number> => {
    const [row] = await prisma.$queryRaw<Array<{ count: bigint }>>`
      SELECT COUNT(*) AS count FROM audit_logs a WHERE ${where} AND ${condition}`
    return Number(row?.count ?? 0)
  }
  // The walk stops at the first break, so what it confirmed is the chain's first `checkedCount` entries.
  const [last] = chain.checkedCount === 0
    ? []
    : await prisma.auditLog.findMany({
        where: { organizationId, entryHash: { not: null } },
        orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
        skip: chain.checkedCount - 1,
        take: 1,
        select: { createdAt: true, id: true },
      })
  const [checkedCount, unchainedCount, brokenEntry] = await Promise.all([
    last
      ? count(Prisma.sql`a.entry_hash IS NOT NULL AND (a.created_at, a.id) <= (${last.createdAt}, ${last.id}::uuid)`)
      : 0,
    // Entries written before the chain existed carry no hash and cannot be checked either way.
    count(Prisma.sql`a.entry_hash IS NULL`),
    chain.firstBreak ? getAuditLogEntry(prisma, chain.firstBreak.id, organizationId, selectedTeamId) : null,
  ])
  return {
    valid: chain.valid,
    checkedCount,
    unchainedCount,
    ...(chain.firstBreak
      ? { firstBreak: { reason: chain.firstBreak.reason, ...(brokenEntry ? { id: brokenEntry.id } : {}) } }
      : {}),
  }
}
