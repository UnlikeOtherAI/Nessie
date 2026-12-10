import type { Prisma } from '@prisma/client'
import { prepareOpenEventPublisher } from '../../control/open-event-publisher.js'
import { HumanAuthorityDeferredError, type WorkerHumanAuthorityDeps } from '../human-authority.js'

/** Prepare external decisions before acquiring the claim lock. The receipt never enters the tool actor context. */
export async function prepareNestedEventPublishers(deps: WorkerHumanAuthorityDeps, runId: string) {
  const rows = await deps.prisma.$queryRaw<Array<{ id: string | null; receipt: unknown }>>`
    SELECT d.id, d.event_publisher AS receipt
    FROM independent_run_admission_receipts n LEFT JOIN agent_trigger_deliveries d ON d.id = ANY(n.trigger_delivery_ids)
      AND d.source LIKE 'event:%'
    WHERE n.run_id = ${runId}::uuid AND n.nested_lineage IS NOT NULL
    ORDER BY d.id`
  if (!rows.length) return null
  const publishers = rows.filter(row => row.id !== null)
  const checks = await Promise.all(publishers.map(publisher =>
    prepareOpenEventPublisher(publisher.receipt, deps.humanAuthorityAdmission)))
  return async (tx: Prisma.TransactionClient) => {
    await tx.$queryRaw`SELECT id FROM runs WHERE id = ${runId}::uuid FOR UPDATE`
    const [current] = await tx.$queryRaw<Array<{ eligible: boolean; ids: string[] }>>`
      SELECT launch_run_contributors_current(n.run_id) AS eligible, ARRAY(
        SELECT d.id::text FROM agent_trigger_deliveries d WHERE d.id = ANY(n.trigger_delivery_ids)
          AND d.source LIKE 'event:%' ORDER BY d.id) AS ids
      FROM independent_run_admission_receipts n WHERE n.run_id = ${runId}::uuid AND n.verified FOR SHARE OF n`
    if (!current || (publishers.length > 0 && !current.eligible) || current.ids.length !== publishers.length
      || !current.ids.every((id, index) => id === publishers[index]?.id)) throw new HumanAuthorityDeferredError('denied')
    for (const check of checks) {
      if (!await check.canCommit(tx)) throw new HumanAuthorityDeferredError('denied')
    }
  }
}
