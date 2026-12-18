import { randomUUID } from 'node:crypto'
import { claimRunExecution, runClaimableSql } from '@nessie/db'
import { PersonalInferenceRunSnapshotSchema } from '@nessie/schemas'
import { Prisma } from '@prisma/client'
import type { RefusedWake } from './queued-run-admission.js'

export type CancellationOptions = {
  /** The claim came from pending and has not started work. */
  claimedUnstarted?: boolean
  /** Only a job that saw a running run at pickup may attempt a crash takeover. */
  recoverFromToken?: string | null
  refusedWake?: RefusedWake
}

/**
 * A redelivery may fail admission before it gets to the usual crash takeover.
 * Only try to recover the running execution seen at pickup. Its old token is
 * a comparison value only. The normal claim must grant this job a fresh one,
 * including when a person asked the silent executor to stop.
 */
const claimSilentRun = async (
  tx: Prisma.TransactionClient, runId: string, previousToken: string | null,
): Promise<{ token: string; discardWakes: false; stopped: boolean } | null> => {
  const [run] = await tx.$queryRaw<Array<{ snapshot: unknown }>>(Prisma.sql`
    SELECT personal_inference_snapshot AS snapshot FROM runs
    WHERE id = ${runId}::uuid AND status = 'running' AND ${runClaimableSql('runs')}
      AND executor_token IS NOT DISTINCT FROM ${previousToken}::uuid
    FOR UPDATE`)
  if (!run) return null
  const token = randomUUID()
  const claim = await claimRunExecution(tx, runId, token, {
    cancelRequested: 'admit',
    personalInferenceSnapshot: run.snapshot === null ? null : PersonalInferenceRunSnapshotSchema.parse(run.snapshot),
  })
  return claim.claimed ? { token, discardWakes: false, stopped: claim.cancelRequested } : null
}

/** Hold the eligible run through terminalization, even if it has no stale deliveries. */
export const lockRunForExit = async (
  tx: Prisma.TransactionClient, runId: string, token: string | null,
  { claimedUnstarted, recoverFromToken, refusedWake }: CancellationOptions,
): Promise<{ token: string | null; discardWakes: boolean; stopped: boolean } | null> => {
  if (token === null && recoverFromToken !== undefined) return claimSilentRun(tx, runId, recoverFromToken)
  // Health changes lock the trigger before runs, as resume and retirement do.
  // No delivery, trigger state or alert is written until we also own the run.
  if (refusedWake) {
    await tx.$queryRaw`SELECT id FROM agent_triggers WHERE id = ${refusedWake.triggerId}::uuid FOR NO KEY UPDATE`
  }
  const eligible = token === null
    ? Prisma.sql`status = 'pending' AND executor_token IS NULL`
    : Prisma.sql`status = 'running' AND executor_token = ${token}::uuid`
  const [run] = await tx.$queryRaw<Array<{ stopped: boolean }>>(Prisma.sql`
    SELECT cancel_requested_at IS NOT NULL AS stopped
    FROM runs WHERE id = ${runId}::uuid AND ${eligible} FOR NO KEY UPDATE`)
  if (!run) return null
  const discardWakes = !run.stopped && (token === null || claimedUnstarted === true)
  if (discardWakes && refusedWake) {
    // A refusal may update one delivery or a folded batch before the generic
    // stale-wake update. Lock both sets together in the same order as resume.
    await tx.$queryRaw`SELECT d.id FROM agent_trigger_deliveries d
      JOIN runs r ON r.id = ${runId}::uuid
      WHERE d.id = ANY(${refusedWake.deliveryIds}::uuid[] || r.drained_trigger_delivery_ids || ARRAY[r.trigger_delivery_id])
      ORDER BY d.id FOR NO KEY UPDATE OF d`
  }
  return { token, discardWakes, stopped: run.stopped }
}
