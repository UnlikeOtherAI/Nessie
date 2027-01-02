import { claimedExpiredWaitSql } from '@nessie/db'
import { Prisma } from '@prisma/client'

/** Async intents survive ordinary completion; explicit run/root stop and pause remain authoritative. */
export const kelpieRunBlockedSql = (alias: 'r' = 'r'): Prisma.Sql => {
  const run = Prisma.raw(alias)
  return Prisma.sql`(${run}.cancel_requested_at IS NOT NULL OR ${run}.pause_requested_at IS NOT NULL
    OR ${run}.status IN ('cancelled','failed') OR EXISTS (
      SELECT 1 FROM runs root WHERE root.id IN (${run}.delegation_root_run_id, ${run}.goal_budget_root_run_id)
        AND (root.cancel_requested_at IS NOT NULL OR root.pause_requested_at IS NOT NULL
          OR root.status = 'cancelled' OR (root.status = 'failed' AND NOT
            ${claimedExpiredWaitSql(Prisma.sql`root.id`, Prisma.sql`${run}.id`)}))))`
}
