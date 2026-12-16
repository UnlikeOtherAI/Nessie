import { randomUUID } from 'node:crypto'
import { claimRunExecution, enqueueQueueJob } from '@nessie/db'
import { QueueRetryAfterError, type PgRealtimeTransport } from '@nessie/runtime'
import { AuthorizedActionContextSchema, parseAgentId, parseRunId, PersonalInferenceRunSnapshotSchema } from '@nessie/schemas'
import type { Prisma, PrismaClient } from '@prisma/client'
import { z } from 'zod'
import type { QueueAttempt } from '../tool-execution-errors.js'
import {
  currentExecutorToken, handBackRunExecutionForRetry, releaseExecutorFence, RunFencedError,
} from '../execute/lifecycle.js'
import { cleanupRunResumeState, cleanupTerminalRun } from '../execute/terminal-cleanup.js'
import { loadConversationReturn, postUnavailableReturn, returnDisposition } from './conversation-return.js'
import { DelegationReadDenied, lockDelegationJob, prepareDelegationViewer } from './records.js'
import type { DelegationAuthorityDeps } from './specialist-authority.js'

export const RETURN_STOP_TOPIC = 'run.return.stopped'

type Notice = Awaited<ReturnType<typeof postUnavailableReturn>>

/** Claim pre-model refusals under the job lock. A retry or an exhausted
 * admission must never terminalise a different worker's active execution. */
export const commitReturnStop = async (db: PrismaClient, rootId: string,
  run: { id: string; personalInferenceSnapshot?: unknown }, status: 'failed' | 'cancelled',
  publish?: (tx: Prisma.TransactionClient) => Promise<Notice>) => {
  const held = currentExecutorToken(run.id)
  const token = held ?? randomUUID()
  const announce = await db.$transaction(async tx => {
    await lockDelegationJob(tx, rootId)
    if (!held) {
      const claim = await claimRunExecution(tx, run.id, token, {
        cancelRequested: 'admit', personalInferenceSnapshot: run.personalInferenceSnapshot
          ? PersonalInferenceRunSnapshotSchema.parse(run.personalInferenceSnapshot) : null,
      })
      if (!claim.claimed) throw new RunFencedError(run.id)
    }
    const notice = await publish?.(tx)
    const stopped = await tx.run.updateMany({
      where: { id: run.id, executorToken: token, status: 'running' },
      data: { status, finishedAt: new Date() },
    })
    if (!stopped.count) throw new RunFencedError(run.id)
    await cleanupRunResumeState(tx, run.id, { executorToken: token, mode: 'required' })
    await tx.run.update({ where: { id: run.id, executorToken: token },
      data: { executorToken: null, executorHeartbeatAt: null } })
    await tx.task.updateMany({ where: { runId: run.id }, data: { status } })
    await enqueueQueueJob(tx, { topic: RETURN_STOP_TOPIC, idempotencyKey: `return-stop:${run.id}`,
      payload: { runId: run.id, recoverNotice: !publish }, maxAttempts: 10 })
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
  if (!recoverNotice) return
  try {
    const returning = await loadConversationReturn(db, run)
    if (!returning) return
    const sourceActor = await prepareDelegationViewer({
      actorContext: AuthorizedActionContextSchema.parse(returning.source.actorContext),
      humanAuthorityAdmission: deps.humanAuthority,
    })
    const announce = await db.$transaction(async tx => {
      const result = await returnDisposition(tx, returning, { basis: [], privateSources: [] }, { sourceActor })
      if (result === 'answer') return postUnavailableReturn(tx, returning.target, 'interrupted')
    })
    await announce?.(transport)
  } catch (error) {
    if (!(error instanceof DelegationReadDenied)) throw error
  }
}

/** A queue failure can happen before admission loads a viewer, or inside
 * settlement itself. Give normal errors the queue's finite retry budget.
 * Its last attempt must be able to fence the run without reading evidence,
 * resolving the broken viewer or attempting the same failed publication. */
export const recoverReturnError = async (db: PrismaClient, runId: string, attempt: QueueAttempt, error: unknown) => {
  if (error instanceof QueueRetryAfterError || error instanceof RunFencedError) throw error
  const run = await db.run.findUnique({ where: { id: runId } })
  if (!run?.delegationRootRunId || !run.continuationOfRunId || run.delegationInvocationId
    || (run.status !== 'pending' && run.status !== 'running')) throw error
  const held = currentExecutorToken(runId)
  if (attempt.attempt < attempt.maxAttempts) {
    if (held) await handBackRunExecutionForRetry(db, runId)
    throw error
  }
  await commitReturnStop(db, run.delegationRootRunId, run, run.cancelRequestedAt ? 'cancelled' : 'failed')
  throw error
}
