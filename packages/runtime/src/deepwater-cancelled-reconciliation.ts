import { Prisma } from '@prisma/client'
import type { LedgerResearchStatusDto } from '@nessie/schemas'
import { applyDeepWaterExecutionStatus } from './deepwater-execution-state.js'
import { deepWaterBriefJson, lockDeepWaterBriefRun, type DeepWaterBriefDb,
  type DeepWaterBriefRun } from './deepwater-brief-run-record.js'
import type { DeepWaterProjectionOutcome } from './deepwater-brief-projection.js'

/** Written under the projection's row lock, before any follow-up can fail or crash. */
export const markDeepWaterCancelledStatusPending = async (
  tx: DeepWaterBriefDb, runId: string, pending: boolean,
): Promise<void> => {
  await tx.$executeRaw(Prisma.sql`
    UPDATE "product_integration_runs"
    SET "result_json" = coalesce("result_json", '{}'::jsonb)
      || jsonb_build_object('cancelledStatusPending', CAST(${pending} AS boolean))
    WHERE "id" = CAST(${runId} AS uuid)
  `)
}

/** Recover execution facts only: cancellation cannot reopen, launch, deliver or wake an agent. */
export const reconcileDeepWaterCancelledStatus = async (
  tx: DeepWaterBriefDb, run: DeepWaterBriefRun, status: LedgerResearchStatusDto,
): Promise<DeepWaterProjectionOutcome> => {
  if (!run.cancelledStatusPending || !run.scopeState) return { applied: false, reason: 'terminal' }
  const execution = applyDeepWaterExecutionStatus(run.scopeState, status)
  await tx.productIntegrationRun.update({ where: { id: run.id }, data: {
    scopeJson: deepWaterBriefJson(execution.state),
  } })
  // An older active read cannot settle cancellation. A terminal status with no
  // verified summary is conclusive too; it must not cause endless polling.
  if (['cancelled', 'complete', 'failed', 'timed_out'].includes(status.status)) {
    await markDeepWaterCancelledStatusPending(tx, run.id, false)
  }
  const next = await lockDeepWaterBriefRun(tx, { organizationId: run.organizationId, runId: run.id })
  if (!next) throw new Error(`DeepWater run ${run.id} vanished under its own row lock`)
  return { applied: true, run: next.run, attached: false, changed: execution.changed,
    newlySettledTurn: null, pendingActionCleared: false, launched: false, ledgerTerminal: null }
}
