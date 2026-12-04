import { Prisma, type PrismaClient, type Run } from '@prisma/client'
import { assertRunAdmission, enqueueQueueJob, IndependentRunAdmissionError, isThreadRunSlotBusy, RunAuthorityOriginError, validateRunExecutionOrigin } from '@nessie/db'
import { RunExecuteJobPayloadSchema } from '@nessie/schemas'
import { lockRootInferenceReservationInTransaction } from '@nessie/team-admin'
import type { EncryptionKeyRingInput } from '@nessie/runtime'
import { proveClosedLocalExecution } from './execute/local-inference-legacy-usage.js'

const PREFIX = 'run-local-receipt-recovery:'

/** Requires the existing root lock. No request is inferred from temporal proximity. */
const reconcileClosedExecution = async (tx: Prisma.TransactionClient, run: Run, keyRing: EncryptionKeyRingInput) => {
  if (!run.localInferenceBindingId || !run.localInferenceHostId || !run.localInferenceModelDigest
    || run.personalInferenceSnapshot || run.modelSubscriptionId || run.goalOwnerId || run.goalOwnerKind
    || run.delegationRootRunId || run.continuationOfRunId || run.goalBudgetRootRunId !== run.id) return null
  const [attempts, invocations, ledger] = await Promise.all([
    tx.localInferenceAttempt.findMany({ where: { runId: run.id } }),
    tx.runInvocation.findMany({ where: { runId: run.id } }),
    tx.tokenLedgerEvent.findMany({ where: { runId: run.id, operationType: 'chat' },
      select: { inferenceInvocationId: true, provider: true, model: true, inputTokens: true, outputTokens: true } }),
  ])
  const proof = proveClosedLocalExecution({ runId: run.id, bindingId: run.localInferenceBindingId,
    hostId: run.localInferenceHostId, modelDigest: run.localInferenceModelDigest,
    createdAt: run.createdAt, budget: run.goalBudgetState, attempts, invocations, ledger, keyRing })
  if (!proof) return null
  for (const receipt of proof.settlements) {
    const changed = await tx.runInvocation.updateMany({ where: { id: receipt.id, runId: run.id,
      rootRunId: run.id, state: 'closed_unknown', closedReason: 'owner_lease_expired' }, data: {
      state: 'confirmed', actualTokens: receipt.tokens, actualCalls: receipt.calls,
      actualToolCalls: receipt.toolCalls, actualActiveMs: receipt.activeMs,
      closedReason: null,
    } })
    if (changed.count !== 1) throw new Error('Local receipt evidence changed during reconciliation')
  }
  await tx.run.update({ where: { id: run.id }, data: { goalBudgetState: proof.budget as Prisma.InputJsonValue } })
  const task = await tx.task.findFirstOrThrow({ where: { runId: run.id }, select: { id: true } })
  await tx.taskEvent.create({ data: { taskId: task.id, eventType: 'run.local_usage_reconciled', payload: {
    runId: run.id, evidenceKey: proof.evidenceKey, accounting: 'conservative_closed_execution',
    previousClosure: 'owner_lease_expired', reservationIds: proof.settlements.map(receipt => receipt.id),
  } } })
  return proof.evidenceKey
}

/** Reconcile older abandoned usage through the same locked proof as the progress sweep. */
export const reconcileLegacyLocalRunUsage = (prisma: PrismaClient, runId: string, keyRing: EncryptionKeyRingInput) =>
  prisma.$transaction(async tx => {
    await lockRootInferenceReservationInTransaction(tx, runId)
    const run = await tx.run.findUniqueOrThrow({ where: { id: runId } })
    return reconcileClosedExecution(tx, run, keyRing)
  })

/** Preserve the original failed job, notice and authority; normal admission rechecks access. */
export const recoverClosedLocalRuns = async (prisma: PrismaClient, keyRing: EncryptionKeyRingInput,
  limit = 5): Promise<number> => {
  const candidates = await prisma.$queryRaw<Array<{ id: string }>>(Prisma.sql`
    SELECT r.id::text AS id FROM runs r WHERE r.status = 'failed'
      AND r.local_inference_binding_id IS NOT NULL AND r.goal_budget_root_run_id = r.id
      AND r.cancel_requested_at IS NULL AND r.pause_requested_at IS NULL
      AND EXISTS (SELECT 1 FROM messages m WHERE m.thread_id = r.thread_id
        AND m.metadata->>'postedByRunId' = r.id::text
        AND m.metadata->'agentFailureNotice'->>'key' = 'root_usage_unknown')
      AND NOT EXISTS (SELECT 1 FROM queue_jobs q WHERE q.idempotency_key LIKE ${PREFIX} || r.id::text || ':%')
    ORDER BY r.created_at, r.id LIMIT ${limit}
  `)
  let recovered = 0
  for (const candidate of candidates) {
    const inserted = await prisma.$transaction(async tx => {
      const before = await tx.run.findUniqueOrThrow({ where: { id: candidate.id } })
      const slot = { agentId: before.agentId, threadId: before.threadId,
        ...(before.principalUserId ? { principalUserId: before.principalUserId } : {}) }
      if (await isThreadRunSlotBusy(tx, slot)) return false
      await lockRootInferenceReservationInTransaction(tx, candidate.id)
      await tx.$queryRaw(Prisma.sql`SELECT id FROM runs WHERE id = ${candidate.id}::uuid FOR NO KEY UPDATE`)
      const run = await tx.run.findUniqueOrThrow({ where: { id: candidate.id } })
      if (run.status !== 'failed' || run.cancelRequestedAt || run.pauseRequestedAt || !run.contextView) return false
      // A newer request or explicit restart owns the conversation now.
      if (await tx.run.findFirst({ where: { agentId: run.agentId, threadId: run.threadId,
        principalUserId: run.principalUserId, createdAt: { gt: run.createdAt } }, select: { id: true } })) return false
      const [original] = await tx.$queryRaw<Array<{ payload: unknown }>>(Prisma.sql`
        SELECT payload FROM queue_jobs WHERE run_id = ${run.id}::uuid AND topic = 'run.execute'
          AND idempotency_key NOT LIKE ${PREFIX + '%'} ORDER BY enqueued_at DESC, id DESC LIMIT 1`)
      const parsed = RunExecuteJobPayloadSchema.safeParse(original?.payload)
      if (!parsed.success || parsed.data.runId !== run.id) return false
      let actorContext
      try { actorContext = await validateRunExecutionOrigin(tx, run.id, parsed.data.actorContext, parsed.data) }
      catch (error) { if (error instanceof RunAuthorityOriginError) return false; throw error }
      try {
        await assertRunAdmission(tx, { ...parsed.data, actorContext })
      } catch (error) {
        if (error instanceof IndependentRunAdmissionError) return false
        throw error
      }
      const evidenceKey = await reconcileClosedExecution(tx, run, keyRing)
      if (!evidenceKey) return false
      if (!await enqueueQueueJob(tx, { topic: 'run.execute', payload: { ...parsed.data, actorContext },
        idempotencyKey: PREFIX + run.id + ':' + evidenceKey })) return false
      await tx.run.update({ where: { id: run.id }, data: {
        status: 'running', finishedAt: null, executorToken: null, executorHeartbeatAt: null,
      } })
      await tx.task.update({ where: { id: parsed.data.taskId }, data: { status: 'in_progress' } })
      return true
    })
    if (inserted) recovered++
  }
  return recovered
}
