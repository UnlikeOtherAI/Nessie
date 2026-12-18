import { Prisma } from '@prisma/client'
import { EXPLICIT_START_DELIVERY } from './manual-trigger-delivery.js'

/**
 * Wakes that will never run, settled as `skipped`. Left `delivered` with
 * nothing to run, one reads as a wake that acted, which would end a one-time
 * arrival watch (`arrivalWakeSql`). A resume and the worker refusing a run whose
 * trigger changed both discard them, and settle only what the rows they ended
 * carried, so a run claimed or a message drained meanwhile keeps its delivery.
 *
 * One lock order, for everything that writes both: runs, then the deliveries
 * of waiting wakes by id (`lockWaitingWakes`), then the waiting messages. A
 * resume and a drain of the same conversation (`drainPendingThreadMessages`)
 * do wait for each other, and cannot deadlock. The one exception is a mailbox
 * switched off (`sync_agent_mail_admitted_trigger`), which deletes the waiting
 * messages first: it holds its trigger's row, which a drain shares and a
 * resume updates before either comes here.
 */

type Tx = Prisma.TransactionClient

// A configured manual rule can fire from Run now or from reconnecting an
// app. The synthetic manual rule recording a person's own start never fires.
export const standingWake = Prisma.sql`d.source IS DISTINCT FROM ${EXPLICIT_START_DELIVERY}`

// A pending internal-event message has one FK, even when more events arrived
// while it waited. Accept only the server's kickoff in this exact slot. Verify
// each extra id against the ledger, including its subject and owning trigger.
const foldedEventIds = Prisma.sql`
  SELECT f.id
  FROM agent_trigger_deliveries first_wake
  JOIN messages m ON m.id = p.message_id AND m.thread_id = p.thread_id AND m.role = 'system'
  CROSS JOIN LATERAL (SELECT m.metadata->'internalEventKickoff' AS kickoff) k
  CROSS JOIN LATERAL jsonb_array_elements(CASE WHEN jsonb_typeof(kickoff->'events') = 'array'
    THEN kickoff->'events' ELSE '[]'::jsonb END) e
  JOIN agent_trigger_deliveries f ON f.id = CASE
    WHEN e->>'deliveryId' ~ '^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$' THEN (e->>'deliveryId')::uuid END
  WHERE first_wake.id = p.trigger_delivery_id AND first_wake.trigger_id = p.trigger_id
    AND first_wake.source = 'internal_event' AND first_wake.run_thread_id = p.thread_id
    AND first_wake.payload->>'outcome' = 'pended'
    AND kickoff->>'triggerId' = p.trigger_id::text
    AND kickoff->'events'->0->>'deliveryId' = p.trigger_delivery_id::text
    AND kickoff->>'event' = first_wake.payload->>'event'
    AND kickoff->>'subjectKey' IS NOT DISTINCT FROM first_wake.subject_key
    AND f.trigger_id = p.trigger_id AND f.run_thread_id = p.thread_id AND f.source = 'internal_event'
    AND f.payload->>'outcome' = 'folded' AND f.payload->>'event' = kickoff->>'event'
    AND f.subject_key IS NOT DISTINCT FROM first_wake.subject_key
    AND f.status = 'delivered' AND NOT trigger_delivery_has_adoption(f.id)`

export const waitingWakeIds = Prisma.sql`array_prepend(p.trigger_delivery_id, ARRAY(${foldedEventIds}))`

export const drainedEventIds = async (tx: Tx, seq: bigint): Promise<string[]> => {
  const rows = await tx.$queryRaw<Array<{ id: string }>>(Prisma.sql`
    SELECT unnest(ARRAY(${foldedEventIds}))::text AS id FROM run_thread_pending_messages p WHERE p.seq = ${seq}`)
  return rows.map(row => row.id)
}

export const skippedWakePayload = Prisma.sql`CASE WHEN source = 'internal_event'
  THEN payload || '{"outcome":"skipped","skipReason":"trigger_paused"}'::jsonb ELSE payload END`

/**
 * Locks the deliveries of the waiting messages (`p`) that match, before any of
 * those messages is written, and answers with their ids. A person's own
 * message is no wake: nothing settles its delivery.
 */
const lockWaitingWakes = async (
  tx: Tx, waiting: Prisma.Sql, carried: readonly string[] = [],
): Promise<string[]> => {
  const rows = await tx.$queryRaw<Array<{ id: string }>>(Prisma.sql`
    SELECT d.id::text AS id FROM agent_trigger_deliveries d
    WHERE ${standingWake} AND (
      d.id IN (SELECT unnest(${waitingWakeIds}) FROM run_thread_pending_messages p WHERE ${waiting})
      OR d.id = ANY(${[...carried]}::uuid[]))
    ORDER BY d.id FOR NO KEY UPDATE OF d`)
  return rows.map((row) => row.id)
}

/**
 * A drain holds the slot. Protect the live agent and trigger references a
 * follow-up would need before locking deliveries. If a parent is being
 * deleted, let its writer finish and the next sweep decide what remains.
 * SHARE also conflicts with an edit or mailbox disable that already holds
 * NO KEY UPDATE. A card recovery touches just its answer.
 */
export const lockSlotWakes = async (
  tx: Tx, slot: { agentId: string; principalUserId?: string; threadId: string; onlyMessageId?: string },
): Promise<boolean> => {
  const waiting = Prisma.sql`p.agent_id = ${slot.agentId}::uuid AND p.thread_id = ${slot.threadId}::uuid
    AND p.principal_user_id IS NOT DISTINCT FROM ${slot.principalUserId ?? null}::uuid
    ${slot.onlyMessageId ? Prisma.sql`AND p.message_id = ${slot.onlyMessageId}::uuid` : Prisma.empty}`
  const [parents] = await tx.$queryRaw<Array<{ ready: boolean }>>(Prisma.sql`
    WITH needed AS MATERIALIZED (
      SELECT DISTINCT p.trigger_id FROM run_thread_pending_messages p WHERE ${waiting}
    ), live AS MATERIALIZED (
      SELECT a.id FROM agents a WHERE a.id = ${slot.agentId}::uuid AND a.deleted_at IS NULL
        AND EXISTS (SELECT 1 FROM needed) FOR KEY SHARE OF a SKIP LOCKED
    ), guarded AS (
      SELECT t.id FROM agent_triggers t JOIN needed n ON n.trigger_id = t.id
      WHERE EXISTS (SELECT 1 FROM live)
      ORDER BY t.id FOR SHARE OF t SKIP LOCKED
    )
    SELECT EXISTS (SELECT 1 FROM live) AND (SELECT count(trigger_id) FROM needed)
      = (SELECT count(*) FROM guarded) AS ready`)
  if (!parents?.ready) return false
  await lockWaitingWakes(tx, waiting)
  return true
}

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
    SET status = 'skipped', next_retry_at = NULL, error_message = 'trigger_paused', payload = ${skippedWakePayload}
    WHERE d.id = ANY(${[...new Set(input.deliveryIds)]}::uuid[]) AND d.status IN ('pending', 'delivered')
      AND ${standingWake}
      AND NOT EXISTS (SELECT 1 FROM runs r WHERE r.trigger_delivery_id = d.id AND r.id <> ALL(${runIds}))
      AND NOT EXISTS (SELECT 1 FROM runs r
        WHERE r.drained_trigger_delivery_ids @> ARRAY[d.id] AND r.id <> ALL(${runIds}))`)
}

/**
 * Discard everything a trigger has queued and not started, as a resume does:
 * its pending runs with their tasks, its kickoffs waiting behind a busy
 * conversation, and the deliveries those carried. A kickoff that began to wait
 * after the lock is not one of them; the drain drops it if its trigger changed.
 */
export const discardTriggerWakes = async (tx: Tx, triggerId: string): Promise<void> => {
  const runs = await tx.run.updateManyAndReturn({
    where: { triggerId, status: 'pending', triggerDelivery: { isNot: { source: EXPLICIT_START_DELIVERY } } },
    data: { finishedAt: new Date(), status: 'cancelled' },
    select: { id: true, triggerDeliveryId: true, drainedTriggerDeliveryIds: true },
  })
  const runIds = runs.map((run) => run.id)
  if (runIds.length) await tx.task.updateMany({ where: { runId: { in: runIds } }, data: { status: 'cancelled' } })
  const carried = runs.flatMap((run) => [run.triggerDeliveryId, ...run.drainedTriggerDeliveryIds])
    .filter((id): id is string => id !== null)
  const locked = await lockWaitingWakes(tx, Prisma.sql`p.trigger_id = ${triggerId}::uuid`, carried)
  const waiting = await tx.$queryRaw<Array<{ deliveryIds: (string | null)[] }>>(Prisma.sql`
    DELETE FROM run_thread_pending_messages p WHERE trigger_id = ${triggerId}::uuid
      AND (trigger_delivery_id IS NULL OR trigger_delivery_id = ANY(${locked}::uuid[]))
    RETURNING ${waitingWakeIds}::text[] AS "deliveryIds"`)
  await skipDiscardedWakes(tx, { runIds, deliveryIds: [
    ...carried,
    ...waiting.flatMap((row) => row.deliveryIds),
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
      AND EXISTS (SELECT 1 FROM agent_trigger_deliveries d
        JOIN agent_triggers rule ON rule.id = d.trigger_id
        WHERE (d.id = r.trigger_delivery_id OR d.id = ANY(r.drained_trigger_delivery_ids))
          AND ${standingWake} AND d.launch_revision <> rule.launch_revision)
    FOR NO KEY UPDATE OF r`)
  if (!run) return []
  // A stale batch can span several rules. Match resume's order, leaving
  // deliveries of current runs unlocked during ordinary cancellation.
  await tx.$queryRaw`SELECT id FROM agent_trigger_deliveries
    WHERE id = ANY(${run.deliveryIds}::uuid[]) ORDER BY id FOR NO KEY UPDATE`
  return run.deliveryIds
}
