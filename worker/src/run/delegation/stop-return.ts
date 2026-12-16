import { randomUUID } from 'node:crypto'
import { claimRunExecution } from '@nessie/db'
import { PersonalInferenceRunSnapshotSchema, AuthorizedActionContextSchema } from '@nessie/schemas'
import { cancelAgentDelegations } from '@nessie/team-admin'
import type { PrismaClient } from '@prisma/client'
import { QueueRetryAfterError } from '@nessie/runtime'
import { currentExecutorToken, releaseExecutorFence, RunFencedError } from '../execute/lifecycle.js'
import { cleanupRunResumeState, cleanupTerminalRun } from '../execute/terminal-cleanup.js'
import type { ExecutionDependencies, RunContext } from '../execute/types.js'
import { returnDisposition, postUnavailableReturn, type PendingConversationReturn } from './conversation-return.js'
import { DelegationReadDenied, lockDelegationJob,
  prepareDelegationViewer, type DelegationLineage } from './records.js'
import type { DelegationAuthorityDeps } from './specialist-authority.js'

/** The same root message id settles success, interruption and loss of access.
 * A pre-model refusal must also own the run. Take its claim inside the
 * transaction, so a queued replay cannot stop another worker's live attempt. */
export const stopConversationReturn = async (db: PrismaClient, returning: PendingConversationReturn,
  run: { id: string; personalInferenceSnapshot?: unknown }, status: 'cancelled' | 'failed',
  deps: DelegationAuthorityDeps, lineage?: DelegationLineage) => {
  const { source, target } = returning
  const held = currentExecutorToken(run.id)
  const token = held ?? randomUUID()
  const sourceActor = await prepareDelegationViewer({
    actorContext: AuthorizedActionContextSchema.parse(source.actorContext),
    humanAuthorityAdmission: deps.humanAuthority,
  }).catch(error => {
    if (error instanceof DelegationReadDenied) return null
    throw error
  })
  const announce = await db.$transaction(async tx => {
    await lockDelegationJob(tx, target.rootRunId)
    if (!held) {
      const claim = await claimRunExecution(tx, run.id, token, {
        cancelRequested: 'admit', personalInferenceSnapshot: run.personalInferenceSnapshot
          ? PersonalInferenceRunSnapshotSchema.parse(run.personalInferenceSnapshot) : null,
      })
      if (!claim.claimed) throw new RunFencedError(run.id)
    }
    const disposition = sourceActor
      ? await returnDisposition(tx, returning, lineage, { sourceActor }) : 'silent'
    const notice = disposition === 'silent' ? undefined
      : await postUnavailableReturn(tx, target, disposition === 'answer' ? 'interrupted' : 'access')
    if (status === 'cancelled' && !lineage) await cancelAgentDelegations(tx, {
      organizationId: target.organizationId, cancelledByUserId: null, runId: run.id,
    })
    const stopped = await tx.run.updateMany({
      where: { id: run.id, executorToken: token, status: 'running' },
      data: { status, finishedAt: new Date() },
    })
    if (!stopped.count) throw new RunFencedError(run.id)
    await cleanupRunResumeState(tx, run.id, { executorToken: token, mode: 'required' })
    await tx.run.update({ where: { id: run.id, executorToken: token },
      data: { executorToken: null, executorHeartbeatAt: null } })
    await tx.task.updateMany({ where: { runId: run.id }, data: { status } })
    return notice
  }).catch(error => {
    if (error instanceof RunFencedError || error instanceof QueueRetryAfterError) throw error
    throw new QueueRetryAfterError('Return settlement could not be confirmed', 1_000, { cause: error })
  })
  releaseExecutorFence(run.id)
  await announce?.(deps.realtimeTransport)
  await cleanupTerminalRun(db, run.id, deps.realtimeTransport ?? null, { mode: 'best-effort' })
}

/** Interrupted returns can only publish fixed copy, including a cancellation
 * after the model has generated partial text. */
export const stopReturningRun = async (deps: ExecutionDependencies, context: RunContext,
  status: 'cancelled' | 'failed') => {
  if (!context.conversationReturn) return false
  await stopConversationReturn(deps.prisma, context.conversationReturn, context.run, status, {
    humanAuthority: deps.humanAuthorityAdmission, realtimeTransport: deps.realtimeTransport,
  }, { basis: context.consumedSources.list(), privateSources: context.consumedSources.privateConversationSources() })
  return true
}
