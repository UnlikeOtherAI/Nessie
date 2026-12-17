import { Prisma, type PrismaClient } from '@prisma/client'

export type RunTriggerDeliveryReference = { triggerId: string; triggerDeliveryId: string; sourceRunId: string }

type Db = PrismaClient | Prisma.TransactionClient
type LineageScope = { runId: string; agentId: string; threadId: string; organizationId: string }

/** One run of the chain, nearest first, as the recursive read answers it. */
type ChainRow = {
  id: string
  trigger_id: string | null
  trigger_delivery_id: string | null
  continuation_of_run_id: string | null
  principal_user_id: string | null
  /** The run was already in the chain: its ancestry loops. */
  cycle: boolean
}

/** What a run's ancestry says: a receipt, no receipt at all, or an ancestry that cannot be trusted. */
type Lineage =
  | { kind: 'receipt'; reference: RunTriggerDeliveryReference }
  | { kind: 'none' }
  | { kind: 'invalid' }

/**
 * The run and its ancestors through `continuation_of_run_id`, in one recursive
 * read, each held to the same agent, thread and organisation. The walk stops
 * after the first run holding a receipt, and after a run it has already seen
 * (that row is returned marked `cycle`). An ancestor outside the scope is not
 * returned, so the chain ends early.
 */
const readChain = (db: Db, scope: LineageScope): Promise<ChainRow[]> => db.$queryRaw<ChainRow[]>(Prisma.sql`
  WITH RECURSIVE chain AS (
    SELECT r.id, r.trigger_id, r.trigger_delivery_id, r.continuation_of_run_id, r.principal_user_id,
      1 AS depth, ARRAY[r.id] AS path, false AS cycle
    FROM runs r
    JOIN threads t ON t.id = r.thread_id
    JOIN channels c ON c.id = t.channel_id
    WHERE r.id = ${scope.runId}::uuid AND r.agent_id = ${scope.agentId}::uuid
      AND r.thread_id = ${scope.threadId}::uuid AND c.organization_id = ${scope.organizationId}::uuid
    UNION ALL
    SELECT p.id, p.trigger_id, p.trigger_delivery_id, p.continuation_of_run_id, p.principal_user_id,
      chain.depth + 1, chain.path || p.id, p.id = ANY(chain.path)
    FROM chain
    JOIN runs p ON p.id = chain.continuation_of_run_id
    JOIN threads t ON t.id = p.thread_id
    JOIN channels c ON c.id = t.channel_id
    WHERE NOT chain.cycle AND chain.trigger_delivery_id IS NULL
      AND p.agent_id = ${scope.agentId}::uuid AND p.thread_id = ${scope.threadId}::uuid
      AND c.organization_id = ${scope.organizationId}::uuid
  )
  SELECT id::text AS id, trigger_id::text AS trigger_id, trigger_delivery_id::text AS trigger_delivery_id,
    continuation_of_run_id::text AS continuation_of_run_id, principal_user_id::text AS principal_user_id, cycle
  FROM chain ORDER BY depth`)

/**
 * A receipt owns one initial run. Physical continuations retain that receipt
 * through their durable lineage, never by claiming its unique dispatch slot.
 * Every run of the chain must keep the run's principal and name no other
 * trigger; a loop, or an ancestor outside the agent, thread or organisation,
 * makes the ancestry invalid. A chain that reaches its root with no receipt
 * anywhere is `none`, as the run alone with neither would be.
 */
const resolveLineage = async (db: Db, scope: LineageScope): Promise<Lineage> => {
  const rows = await readChain(db, scope)
  const [first] = rows
  if (!first) return { kind: 'invalid' }
  if (!first.trigger_delivery_id && !first.continuation_of_run_id) return { kind: 'none' }
  let triggerId: string | null = null
  for (const row of rows) {
    if (row.cycle || row.principal_user_id !== first.principal_user_id) return { kind: 'invalid' }
    if (row.trigger_id) {
      if (triggerId && triggerId !== row.trigger_id) return { kind: 'invalid' }
      triggerId = row.trigger_id
    }
    if (row.trigger_delivery_id) {
      return row.trigger_id && row.trigger_id === triggerId
        ? { kind: 'receipt', reference: { triggerId: row.trigger_id, triggerDeliveryId: row.trigger_delivery_id,
          sourceRunId: row.id } }
        : { kind: 'invalid' }
    }
  }
  // No receipt: the root was reached (`none`), or an ancestor was outside the scope (`invalid`).
  return rows[rows.length - 1]!.continuation_of_run_id === null ? { kind: 'none' } : { kind: 'invalid' }
}

/**
 * The receipt a run holds through its lineage. Missing or inconsistent
 * ancestry grants no trigger authority: null for both, as callers that need a
 * receipt have always read it.
 */
export const resolveRunTriggerDelivery = async (
  prisma: Db,
  input: LineageScope,
): Promise<RunTriggerDeliveryReference | null> => {
  const lineage = await resolveLineage(prisma, input)
  return lineage.kind === 'receipt' ? lineage.reference : null
}

/**
 * Where a run's occurrence was given to run, as `isOccurrenceThread` reads it
 * (docs/plans/2026-12-17-agent-conversation-organisation.md → D1):
 *
 * - `found`: the receipt its lineage holds, and the thread that receipt was
 *   queued in (null for a receipt from before the column).
 * - `none`: no receipt anywhere in an ancestry that is sound (a run with
 *   neither a delivery nor a continuation, and a continuation of such a run).
 *   The caller compares with the trigger's target, as it always did.
 * - `invalid`: an ancestry that was rejected — another thread, agent,
 *   organisation, trigger or principal, a loop, or a receipt that does not
 *   exist. Every caller refuses it; it never falls back to the target.
 */
export type RunOccurrence =
  | { kind: 'found'; runThreadId: string | null }
  | { kind: 'none' }
  | { kind: 'invalid' }

export const resolveRunOccurrenceDelivery = async (
  prisma: Db,
  input: LineageScope,
): Promise<RunOccurrence> => {
  const lineage = await resolveLineage(prisma, input)
  if (lineage.kind !== 'receipt') return lineage
  const delivery = await prisma.agentTriggerDelivery.findFirst({
    where: { id: lineage.reference.triggerDeliveryId, triggerId: lineage.reference.triggerId },
    select: { runThreadId: true },
  })
  return delivery ? { kind: 'found', runThreadId: delivery.runThreadId } : { kind: 'invalid' }
}

/** The delivery `isOccurrenceThread` compares with: none compares with the target. Refuse `invalid` first. */
export const occurrenceDeliveryOf = (occurrence: RunOccurrence): { runThreadId: string | null } | null =>
  occurrence.kind === 'found' ? { runThreadId: occurrence.runThreadId } : null
