import type { PrismaClient } from '@prisma/client'
import { computeNextCronRunAt, type HumanAuthorityAdmission } from '@nessie/runtime'
import { WorkflowBindingV2Schema } from '@nessie/schemas'
import { commitWorkflowSignal, type WorkflowSignal } from '@nessie/team-admin'
import { prepareWorkflowSignal } from './workflow-ticket-events.js'

type Clock = { id: string; cron: string; at: Date; claim: Date }

/** Claim short batches, then perform identity admission outside all SQL locks.
 * Delivery and advancement share one transaction. Late ticks coalesce to one
 * invocation and a lost worker leaves the same tick available for retry. */
export async function sweepWorkflowSchedules(db: PrismaClient, admission?: HumanAuthorityAdmission, now = new Date()) {
  await db.$executeRaw`UPDATE workflow_runs_v2 SET status = 'reconciling', version = version + 1
    WHERE status = 'running' AND heartbeat_at < now() - interval '15 minutes'`
  const clocks = await db.$queryRaw<Clock[]>`
    WITH due AS (
      SELECT c.binding_id, c.cron FROM workflow_schedule_clocks c
      JOIN workflow_bindings b ON b.id = c.binding_id
      JOIN workflow_installations_v2 i ON b.installation_id = i.id
      WHERE c.next_at <= ${now} AND (c.claim_until IS NULL OR c.claim_until < ${now})
        AND i.revoked_at IS NULL AND i.grant_id IS NOT NULL
      ORDER BY c.next_at, c.binding_id LIMIT 20 FOR UPDATE OF c SKIP LOCKED
    )
    UPDATE workflow_schedule_clocks c SET claim_until = ${now}::timestamp + interval '2 minutes'
    FROM due WHERE c.binding_id = due.binding_id AND c.cron = due.cron
    RETURNING c.binding_id AS id, c.cron, c.next_at AS at, c.claim_until AS claim`
  const results = await Promise.allSettled(clocks.map(async clock => {
    const binding = await db.workflowBinding.findUnique({
      where: { id: clock.id }, include: { installation: { include: { revision: { include: { definition: true } } } } },
    })
    if (!binding) return
    const { organizationId, teamId } = binding.installation.revision.definition
    const selector = WorkflowBindingV2Schema.parse(binding.selector)
    const trigger = { kind: 'schedule' as const, cron: clock.cron }
    const signal: WorkflowSignal = {
      facts: selector, trigger, occurredAt: clock.at, payload: { scheduledAt: clock.at.toISOString() },
      deliveryId: [clock.id, clock.cron, clock.at.toISOString()].join('/'),
    }
    const authority = await prepareWorkflowSignal(db, organizationId, teamId, signal, admission)
    const next = computeNextCronRunAt({ config: { cron: clock.cron, timezone: 'UTC' }, currentDate: now })
    if (!next) throw new Error('INVALID_WORKFLOW_SCHEDULE')
    await db.$transaction(async tx => {
      const changed = await tx.$executeRaw`
        UPDATE workflow_schedule_clocks SET next_at = ${next}, claim_until = NULL
        WHERE binding_id = ${clock.id}::uuid AND cron = ${clock.cron}
          AND next_at = ${clock.at} AND claim_until = ${clock.claim}`
      if (changed && authority && authority.grantId === binding.installation.grantId)
        await commitWorkflowSignal(tx, authority.actor, authority.grantId, signal)
    })
  }))
  const failure = results.find(r => r.status === 'rejected')
  if (failure?.status === 'rejected') throw failure.reason
  return clocks.length
}
