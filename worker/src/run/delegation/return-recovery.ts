import { randomUUID } from 'node:crypto'
import { claimRunExecution, enqueueQueueJob, runOrphanedSql } from '@nessie/db'
import { QueueRetryAfterError, type PgRealtimeTransport } from '@nessie/runtime'
import { AuthorizedActionContextSchema, parseAgentId, parseRunId, PersonalInferenceRunSnapshotSchema } from '@nessie/schemas'
import { cancelAgentDelegations } from '@nessie/team-admin'
import { Prisma, type PrismaClient, type Run } from '@prisma/client'
import { z } from 'zod'
import type { QueueAttempt } from '../tool-execution-errors.js'
import {
  currentExecutorToken, handBackRunExecutionForRetry, releaseExecutorFence, RunFencedError,
} from '../execute/lifecycle.js'
import { cleanupRunResumeState, cleanupTerminalRun } from '../execute/terminal-cleanup.js'
import { loadConversationReturn, postUnavailableReturn, returnDisposition } from './conversation-return.js'
import { DelegationReadDenied, lockDelegationJob, prepareDelegationViewer } from './records.js'
import { HumanAuthorityDeferredError } from '../human-authority.js'
import { specialistAuthorityUnavailable, type DelegationAuthorityDeps } from './specialist-authority.js'

export const RETURN_STOP_TOPIC = 'run.return.stopped'
const AUTHORITY_ATTEMPTS = 10

type Notice = Awaited<ReturnType<typeof postUnavailableReturn>>

/** Claim pre-model refusals under the job lock. A retry or an exhausted
 * admission must never terminalise a different worker's active execution. */
export const commitReturnStop = async (db: PrismaClient, rootId: string,
  run: { id: string; personalInferenceSnapshot?: unknown }, status: 'failed' | 'cancelled',
  policy: 'silent' | 'recover' | 'orphan' | ((tx: Prisma.TransactionClient) => Promise<Notice>)) => {
  const held = currentExecutorToken(run.id)
  const token = held ?? randomUUID()
  const announce = await db.$transaction(async tx => {
    await lockDelegationJob(tx, rootId)
    if (policy === 'orphan') {
      // Recheck the queue and executor after taking the run lock. A new job
      // or heartbeat since selection takes precedence over the repair.
      await tx.$queryRaw`SELECT id FROM runs WHERE id = ${run.id}::uuid FOR NO KEY UPDATE`
      const orphan = await tx.$queryRaw<{ id: string }[]>(Prisma.sql`
        SELECT r.id FROM runs r WHERE r.id = ${run.id}::uuid
          AND r.status IN ('pending','running') AND ${runOrphanedSql('r')}`)
      if (!orphan.length) throw new RunFencedError(run.id)
    }
    if (!held) {
      const claim = await claimRunExecution(tx, run.id, token, {
        cancelRequested: 'admit', personalInferenceSnapshot: run.personalInferenceSnapshot
          ? PersonalInferenceRunSnapshotSchema.parse(run.personalInferenceSnapshot) : null,
      })
      if (!claim.claimed) throw new RunFencedError(run.id)
    }
    const notice = typeof policy === 'function' ? await policy(tx) : undefined
    const stopped = await tx.run.updateMany({
      where: { id: run.id, executorToken: token, status: 'running' },
      data: { status, finishedAt: new Date() },
    })
    if (!stopped.count) throw new RunFencedError(run.id)
    const assignment = await tx.agentDelegation.findFirstOrThrow({
      where: { rootRunId: rootId }, select: { organizationId: true },
    })
    await cancelAgentDelegations(tx, {
      organizationId: assignment.organizationId, cancelledByUserId: null, runId: run.id,
    })
    await tx.agentDelegation.updateMany({
      where: { rootRunId: rootId, deliveredAt: null }, data: { deliveredAt: new Date() },
    })
    await cleanupRunResumeState(tx, run.id, { executorToken: token, mode: 'required' })
    await tx.run.update({ where: { id: run.id, executorToken: token },
      data: { executorToken: null, executorHeartbeatAt: null } })
    await tx.task.updateMany({ where: { runId: run.id }, data: { status } })
    await enqueueQueueJob(tx, { topic: RETURN_STOP_TOPIC, idempotencyKey: `return-stop:${run.id}`,
      payload: { runId: run.id, recoverNotice: policy === 'recover' || policy === 'orphan' }, maxAttempts: 10 })
    return notice
  })
  releaseExecutorFence(run.id)
  return announce
}

/** Only terminal identity crosses the queue. The end marker must clear the
 * thinking bubble even if the reader can no longer see the original answer. */
export const finishStoppedReturn = async (db: PrismaClient, transport: PgRealtimeTransport, payload: unknown,
  deps: DelegationAuthorityDeps) => {
  const { runId, recoverNotice } = z.object({ runId: z.string().uuid(), recoverNotice: z.boolean() }).parse(payload)
  const run = await db.run.findFirst({ where: { id: runId, status: { in: ['failed', 'cancelled'] } } })
  if (!run) return
  await transport.publishSse(run.threadId, 'stream.done', {
    runId: parseRunId(run.id), agentId: parseAgentId(run.agentId),
  }, { idempotencyKey: `return-stop:${run.id}:stream-done` })
  await cleanupTerminalRun(db, runId, transport, { mode: 'best-effort' })
  if (recoverNotice) await recoverReturnNotice(db, run, { ...deps, realtimeTransport: transport })
}

/** Retry the notice from persisted evidence only. A budget checkpoint is
 * another possible owner, so recheck it under the same lock as fan-in. */
export const recoverReturnNotice = async (db: PrismaClient, run: Run, deps: DelegationAuthorityDeps,
  checkpoint?: { id: string; evidenceLost: boolean }) => {
  try {
    const returning = await loadConversationReturn(db, run)
    if (!returning) return false
    const sourceActor = await prepareDelegationViewer({
      actorContext: AuthorizedActionContextSchema.parse(returning.source.actorContext),
      humanAuthorityAdmission: deps.humanAuthority,
    })
    const announce = await db.$transaction(async tx => {
      await lockDelegationJob(tx, returning.target.rootRunId)
      if (checkpoint) {
        const available = await tx.$queryRaw<{ id: string }[]>`
          SELECT id FROM run_checkpoints WHERE id = ${checkpoint.id}::uuid AND run_id = ${run.id}::uuid
            AND consumed_by_run_id IS NULL FOR UPDATE`
        if (!available.length) return
      }
      const stored = await tx.run.findUniqueOrThrow({ where: { id: run.id }, select: {
        basisScopes: true, triggerMessage: { select: { basisScopes: true, disclosureSources: true } },
        checkpoint: { select: { disclosureSources: true } },
      } })
      const lineage = !stored.triggerMessage || checkpoint?.evidenceLost ? undefined : {
        basis: [...stored.basisScopes, ...stored.triggerMessage.basisScopes],
        privateSources: [...stored.triggerMessage.disclosureSources, ...stored.checkpoint?.disclosureSources ?? []],
      }
      const result = await returnDisposition(tx, returning, lineage, { sourceActor })
      if (result !== 'silent') return postUnavailableReturn(tx, returning.target,
        result === 'answer' ? 'interrupted' : 'access')
    })
    await announce?.(deps.realtimeTransport)
  } catch (error) {
    if (!(error instanceof DelegationReadDenied)) throw error
  }
  return true
}

/** A queue failure can happen before admission loads a viewer, or inside
 * settlement itself. Give normal errors the queue's finite retry budget.
 * Its last attempt must be able to fence the run without reading evidence,
 * resolving the broken viewer or attempting the same failed publication. */
export const recoverReturnError = async (db: PrismaClient, runId: string, attempt: QueueAttempt, error: unknown) => {
  if (error instanceof RunFencedError) throw error
  // Queue deferrals increase maxAttempts on every nack. Bound authority by
  // the monotonically increasing claim number instead of that moving limit.
  const deferred = error instanceof QueueRetryAfterError
  const authority = error instanceof HumanAuthorityDeferredError || specialistAuthorityUnavailable(error)
  if (deferred && (!authority || attempt.attempt < AUTHORITY_ATTEMPTS)) throw error
  const run = await db.run.findUnique({ where: { id: runId } })
  if (!run?.delegationRootRunId || !run.continuationOfRunId || run.delegationInvocationId
    || (run.status !== 'pending' && run.status !== 'running')) throw error
  const held = currentExecutorToken(runId)
  if (!deferred && attempt.attempt < attempt.maxAttempts) {
    if (held) await handBackRunExecutionForRetry(db, runId)
    throw error
  }
  await commitReturnStop(db, run.delegationRootRunId, run, run.cancelRequestedAt ? 'cancelled' : 'failed', 'recover')
  if (!deferred) throw error
}

/** The last queue claim can die during settlement. Once no executor, task
 * starter or run.execute job can recover it, acquire a fresh execution fence. */
export const sweepOrphanedReturns = async (db: PrismaClient, limit: number) => {
  const rows = await db.$queryRaw<{ id: string }[]>(Prisma.sql`
    SELECT r.id FROM runs r
    WHERE r.delegation_root_run_id IS NOT NULL AND r.delegation_invocation_id IS NULL
      AND r.continuation_of_run_id IS NOT NULL AND r.status IN ('pending', 'running')
      AND EXISTS (SELECT 1 FROM agent_delegations d WHERE d.root_run_id = r.delegation_root_run_id
        AND d.depth = 1 AND d.continuation_run_id IS NOT NULL AND d.coordinator_agent_id = r.agent_id
        AND d.return_thread_id = r.thread_id AND d.requesting_user_id IS NOT NULL AND d.outcome_job_id IS NULL)
      AND ${runOrphanedSql('r')}
    ORDER BY r.created_at, r.id LIMIT ${limit}`)
  for (const { id } of rows) {
    try {
      const run = await db.run.findUnique({ where: { id } })
      if (!run?.delegationRootRunId) continue
      try {
        if (!await loadConversationReturn(db, run)) continue
      } catch (error) {
        if (!(error instanceof DelegationReadDenied)) throw error
      }
      await commitReturnStop(db, run.delegationRootRunId, run, run.cancelRequestedAt ? 'cancelled' : 'failed',
        'orphan')
    } catch (error) {
      if (!(error instanceof RunFencedError)) console.error('[worker.delegation] return recovery failed', id, error)
    }
  }
}
