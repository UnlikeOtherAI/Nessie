import type { PrismaClient } from '@prisma/client'
import { enqueueQueueJob } from '@nessie/db'
import { z } from 'zod'

export const SALES_TOPIC = 'clients.sales-lifecycle.evaluate'
export const SalesJob = z.object({
  relationshipId: z.string().uuid(), teamId: z.string().uuid(), generation: z.number().int(),
  rulesVersion: z.number().int(), queuedAt: z.string().datetime(), lease: z.string().datetime(),
}).strict()
export type SalesJob = z.infer<typeof SalesJob>
const key = (id: string, generation: number, rules: number, time: Date) =>
  ['sales-lifecycle', id, generation, rules, time.getTime()].join(':')

// An event writer only advances generation and sets evaluate_after in its
// own transaction. An expired lease with a dead job is recoverable. A live
// job can wait in a busy queue without having its lease stolen by this sweep.
export async function enqueueDueSalesClassifications(prisma: PrismaClient, teamId: string | null = null) {
  return prisma.$transaction(async tx => {
    const rows = await tx.$queryRaw<Array<{ id: string; team_id: string; generation: number;
      sales_rules_version: number; evaluate_after: Date }>>`
      SELECT r.id, r.team_id, r.generation, t.sales_rules_version, r.evaluate_after
      FROM sales_relationships r JOIN teams t ON t.id = r.team_id
      WHERE (${teamId}::uuid IS NULL OR r.team_id = ${teamId}::uuid)
        AND r.evaluate_after <= timezone('UTC', now()) AND NOT EXISTS (
        SELECT 1 FROM queue_jobs j WHERE j.status IN ('pending', 'processing')
          AND j.idempotency_key = concat_ws(':', 'sales-lifecycle', r.id, r.generation,
            t.sales_rules_version, (extract(epoch FROM r.evaluate_after) * 1000)::bigint))
      ORDER BY r.evaluate_after, r.id LIMIT 32 FOR UPDATE OF r SKIP LOCKED`
    const lease = new Date(Date.now() + 120_000)
    for (const row of rows) {
      await tx.salesRelationship.update({ where: { id: row.id }, data: { evaluateAfter: lease } })
      await enqueueQueueJob(tx, { topic: SALES_TOPIC,
        idempotencyKey: key(row.id, row.generation, row.sales_rules_version, lease),
        payload: { relationshipId: row.id, teamId: row.team_id, generation: row.generation,
          rulesVersion: row.sales_rules_version, queuedAt: row.evaluate_after.toISOString(),
          lease: lease.toISOString() },
      })
    }
    return rows.length
  })
}
