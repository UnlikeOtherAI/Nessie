import { Prisma } from '@prisma/client'

/**
 * Wakes that will never run, settled as `skipped`. Left `delivered` with
 * nothing to run, one reads as a wake that acted, which would end a one-time
 * arrival watch (`arrivalWakeSql`). The two places that discard one, a resume
 * and the worker refusing a run whose trigger changed, work in the same order:
 * take the rows that carry the deliveries (runs, then waiting messages), end
 * them, and settle only what those rows carried. So a run claimed or a message
 * drained meanwhile keeps its delivery, and neither waits for the other.
 */

type Tx = Prisma.TransactionClient

/**
 * Settles `deliveryIds`, carried by the runs in `runIds` and by waiting
 * messages just deleted, with the reason the poller writes for a kickoff a
 * pause overtook (`settleStalePendingTriggerDeliveries`). One that any other
 * run took is that run's. A person's own message (a `manual` trigger) keeps
 * its delivery: it records who sent it.
 */
export const skipDiscardedWakes = async (
  tx: Tx, input: { deliveryIds: readonly string[]; runIds: readonly string[] },
): Promise<void> => {
  if (!input.deliveryIds.length) return
  const runIds = Prisma.sql`${[...input.runIds]}::uuid[]`
  await tx.$executeRaw(Prisma.sql`
    UPDATE agent_trigger_deliveries d
    SET status = 'skipped', next_retry_at = NULL, error_message = 'trigger_paused'
    FROM agent_triggers rule
    WHERE d.id = ANY(${[...new Set(input.deliveryIds)]}::uuid[]) AND d.status IN ('pending', 'delivered')
      AND rule.id = d.trigger_id AND rule.type <> 'manual'
      AND NOT EXISTS (SELECT 1 FROM runs r WHERE r.trigger_delivery_id = d.id AND r.id <> ALL(${runIds}))
      AND NOT EXISTS (SELECT 1 FROM runs r
        WHERE r.drained_trigger_delivery_ids @> ARRAY[d.id] AND r.id <> ALL(${runIds}))`)
}

/**
 * Discard everything a trigger has queued and not started, as a resume does:
 * its pending runs with their tasks, its kickoffs waiting behind a busy
 * conversation, and the deliveries those carried.
 */
export const discardTriggerWakes = async (tx: Tx, triggerId: string): Promise<void> => {
  const runs = await tx.run.updateManyAndReturn({
    where: { triggerId, status: 'pending' },
    data: { finishedAt: new Date(), status: 'cancelled' },
    select: { id: true, triggerDeliveryId: true, drainedTriggerDeliveryIds: true },
  })
  const runIds = runs.map((run) => run.id)
  if (runIds.length) await tx.task.updateMany({ where: { runId: { in: runIds } }, data: { status: 'cancelled' } })
  const waiting = await tx.$queryRaw<Array<{ deliveryId: string | null }>>(Prisma.sql`
    DELETE FROM run_thread_pending_messages WHERE trigger_id = ${triggerId}::uuid
    RETURNING trigger_delivery_id::text AS "deliveryId"`)
  await skipDiscardedWakes(tx, { runIds, deliveryIds: [
    ...runs.flatMap((run) => [run.triggerDeliveryId, ...run.drainedTriggerDeliveryIds]),
    ...waiting.map((row) => row.deliveryId),
  ].filter((id): id is string => id !== null) })
}

/**
 * Locks a run about to be cancelled and answers with the deliveries that are
 * discarded with it (`skipDiscardedWakes`, once it is cancelled): all it
 * carried, when a trigger behind it was paused or changed since it fired (its
 * launch revision moved). None for a run that started, unless
 * `claimedUnstarted` says this caller claimed it from `pending` and executed
 * nothing; for one a person asked to stop; or for one cancelled while its
 * triggers stand.
 */
export const lockDiscardedRunWakes = async (
  tx: Tx, input: { runId: string; claimedUnstarted?: boolean },
): Promise<string[]> => {
  const [run] = await tx.$queryRaw<Array<{ deliveryIds: string[] }>>(Prisma.sql`
    SELECT array_remove(array_append(r.drained_trigger_delivery_ids, r.trigger_delivery_id), NULL)::text[] AS "deliveryIds"
    FROM runs r
    WHERE r.id = ${input.runId}::uuid AND r.cancel_requested_at IS NULL
      AND (r.status = 'pending' OR (r.status = 'running' AND ${input.claimedUnstarted === true}))
      AND EXISTS (SELECT 1 FROM agent_trigger_deliveries stale
        JOIN agent_triggers changed ON changed.id = stale.trigger_id
        WHERE (stale.id = r.trigger_delivery_id OR stale.id = ANY(r.drained_trigger_delivery_ids))
          AND changed.type <> 'manual' AND stale.launch_revision <> changed.launch_revision)
    FOR NO KEY UPDATE OF r`)
  return run?.deliveryIds ?? []
}
