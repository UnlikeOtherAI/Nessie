import { createWorkerHumanAuthority, HumanAuthorityDeferredError } from '../run/human-authority.js'
import { prepareNestedEventPublishers } from '../run/execute/nested-event-publishers.js'
import { assertContributingRunAuthority } from '../run/execute/nested-manual-authority.js'
import { releaseLocalInferenceResource, type FileService } from '@nessie/runtime'
import {
  IndependentRunAdmissionError, lockRunTriggerContributors, RunAuthorityOriginError,
  runHasCurrentStartOccurrence, validateRunExecutionOrigin,
} from '@nessie/db'
import { AuthorizedActionContextSchema, TaskSetSourceSchema, TaskSetDisclosureSchema } from '@nessie/schemas'
import { z } from 'zod'
import { TaskSetSourceError } from '@nessie/knowledge'
import {
  assertTaskSetActor, assertTaskSetDisclosure, authorizeTaskSetSource,
  enqueueTaskSet, lockTaskSet, taskSetJson, TaskSetError,
} from '@nessie/team-admin'
import {
  claimRunForExecution, RunFencedError, startExecutorHeartbeat, withRunExecutorFence,
} from '../run/execute/lifecycle.js'
import { claimTaskSetItem } from './admission.js'
import { importTaskSetSource } from './import.js'
import { assertTaskSetFence } from './journal.js'
import { processTaskSetItem, type TaskSetClaim, type TaskSetProcessorDeps } from './processor.js'
import { changeTaskSetHealth, changeTaskSetHealthInTransaction, TaskSetBlocked, TaskSetWait } from './state.js'
import { finalizeTaskSet } from './finalize.js'
import { buildTaskSetSearchTools } from './search.js'

type Deps = TaskSetProcessorDeps & { fileService: FileService }
type Outcome = { result: string; disclosure: unknown } | { reason: string; waiting: boolean; offline?: boolean }
const PendingOutcomeSchema = z.union([
  z.object({ result: z.string(), disclosure: TaskSetDisclosureSchema }).strict(),
  z.object({ reason: z.string(), waiting: z.boolean(), offline: z.boolean().optional() }).strict(),
])

/** Cursor, result, run and next wakeup commit together under the current fence. */
export const settleTaskSetItem = async (
  deps: Pick<Deps, 'prisma'>, claim: TaskSetClaim, fence: string, proposed: Outcome,
): Promise<boolean> => deps.prisma.$transaction(async (tx) => {
  await lockTaskSet(tx, claim.set.id)
  await assertTaskSetFence(tx, claim, fence)
  const set = await tx.taskSet.findUniqueOrThrow({ where: { id: claim.set.id } })
  const item = await tx.taskSetItem.findUniqueOrThrow({ where: { id: claim.item.id } })
  if (set.currentItemId !== item.id || item.currentAttemptId !== claim.attempt.id) {
    throw new RunFencedError(claim.attempt.runId)
  }
  let withdrawn = false
  if ('result' in proposed) {
    try {
      await lockRunTriggerContributors(tx, claim.attempt.runId)
    } catch (error) {
      if (!(error instanceof IndependentRunAdmissionError)) throw error
      withdrawn = true
    }
  }
  const outcome = withdrawn ? { reason: 'independent_run_admission_required', waiting: false } : proposed
  const run = await tx.run.findUniqueOrThrow({ where: { id: claim.attempt.runId } })
  if (run.inferenceResourceAdmissionId) {
    const released = await releaseLocalInferenceResource(tx, { admissionId: run.inferenceResourceAdmissionId })
    if (!released) {
      // Receipt confirmation, not a lease timeout, releases a local slot.
      await tx.taskSetAttempt.update({ where: { id: claim.attempt.id }, data: {
        status: 'settling', pendingOutcome: taskSetJson(PendingOutcomeSchema.parse(outcome)),
        reason: 'waiting_for_stop_confirmation', statusChangedAt: new Date(),
      } })
      await tx.run.update({ where: { id: run.id }, data: { status: 'pending', executorToken: null, executorHeartbeatAt: null } })
      await tx.taskSet.update({ where: { id: set.id }, data: { nextAttemptAt: new Date(Date.now() + 30_000) } })
      const admission = await tx.inferenceResourceAdmission.findUnique({
        where: { id: run.inferenceResourceAdmissionId }, select: { state: true },
      })
      await changeTaskSetHealthInTransaction(tx, set.id, {
        reason: admission?.state === 'uncertain' ? 'termination_uncertain' : 'waiting_for_stop_confirmation',
        waiting: admission?.state !== 'uncertain',
      })
      return false
    }
  }
  const now = new Date()
  const success = 'result' in outcome
  const stopped = ['paused', 'cancelled'].includes(set.status)
  const failures = await tx.taskSetAttempt.count({ where: {
    itemId: item.id, number: { gt: item.retryBase }, status: 'failed',
  } })
  const retry = !success && outcome.waiting || !success
    && outcome.reason === 'processor_failed' && failures + 1 < set.maxAttempts
  await tx.taskSetAttempt.update({ where: { id: claim.attempt.id }, data: {
    status: success ? 'completed' : outcome.waiting || stopped ? 'interrupted' : 'failed',
    reason: success ? null : outcome.reason, statusChangedAt: now,
  } })
  await tx.run.update({ where: { id: run.id }, data: {
    status: success ? 'completed' : stopped ? 'cancelled' : 'failed', finishedAt: now,
    executorToken: null, executorHeartbeatAt: null,
  } })
  await tx.task.update({ where: { id: claim.attempt.taskId }, data: {
    status: success ? 'done' : stopped ? 'cancelled' : 'failed',
  } })
  await tx.taskSetItem.update({ where: { id: item.id }, data: {
    currentAttemptId: null, statusChangedAt: now,
    status: success ? 'completed' : stopped || retry ? 'pending' : 'failed',
    reason: success ? null : outcome.reason,
    ...(success ? { result: outcome.result, resultDisclosure: taskSetJson(outcome.disclosure) } : {}),
  } })
  const delayMs = success ? 0 : Math.min(300_000, 5_000 * 2 ** Math.min(failures, 6))
  const updated = await tx.taskSet.update({ where: { id: set.id }, data: {
    currentItemId: null, revision: { increment: 1 }, nextAttemptAt: new Date(now.getTime() + delayMs),
    ...(success ? { nextSequence: { increment: 1 }, completedItems: { increment: 1 },
      ...(!stopped ? { status: 'running', reason: null, offlineSince: null } : {}) } : {}),
  } })
  if (!stopped && success) await enqueueTaskSet(tx, set.id, updated.revision)
  if (!stopped && !success) await changeTaskSetHealthInTransaction(tx, set.id, {
    ...outcome, waiting: retry, delayMs,
  })
  return true
})

const classify = (error: unknown): Exclude<Outcome, { result: string }> => {
  if (error instanceof HumanAuthorityDeferredError) return { reason: 'task_set_authorization', waiting: true }
  if (error instanceof TaskSetWait) return { reason: error.reason, waiting: true, offline: error.offline }
  if (error instanceof IndependentRunAdmissionError) return { reason: 'independent_run_admission_required', waiting: false }
  if (error instanceof RunAuthorityOriginError) return { reason: 'task_set_authorization', waiting: false }
  if (error instanceof TaskSetBlocked) return { reason: error.reason, waiting: false }
  if (error instanceof TaskSetError) return { reason: error.code.toLowerCase(), waiting: false }
  if (error instanceof TaskSetSourceError) return { reason: error.code, waiting: false }
  // Raw provider messages can contain prompts or credentials. The persisted
  // remedy is structural; diagnostic data stays in the provider's own journal.
  return { reason: 'processor_failed', waiting: false }
}

export const executeTaskSet = async (
  deps: Deps, id: string, signal?: AbortSignal, revision?: number,
): Promise<void> => {
  let claim: TaskSetClaim | null = null
  let expectedRevision = revision
  try {
    const set = await deps.prisma.taskSet.findUnique({ where: { id } })
    if (!set) return
    if (revision !== undefined && set.revision !== revision) return
    expectedRevision = set.revision
    if (set.status === 'completed') {
      if (set.deliveryStatus === 'pending') await finalizeTaskSet(deps, id)
      return
    }
    if (!['running', 'waiting', 'importing'].includes(set.status) && !set.currentItemId) return
    const authorize = async () => {
      const actor = AuthorizedActionContextSchema.parse(set.launchOrigin)
      if (claim) await assertContributingRunAuthority(deps, claim.attempt.runId)
      await createWorkerHumanAuthority(deps, actor)()
      await assertTaskSetActor(deps.prisma, actor)
      await assertTaskSetDisclosure(deps.prisma, actor, set.disclosure)
      if (!set.source) return
      const source = await authorizeTaskSetSource(deps.prisma, actor, TaskSetSourceSchema.parse(set.source), {
        processingAgentId: set.executionAgentId,
      })
      if (source.attachmentId !== set.sourceAttachmentId) throw new TaskSetBlocked('source_revision_changed')
    }
    if (!set.currentItemId) await authorize()
    if (set.status === 'importing') {
      await importTaskSetSource(deps.prisma, deps.fileService, id, signal, set.revision)
      return
    }
    const admitted = await claimTaskSetItem(deps.prisma, id, set.revision)
    if (admitted === 'stale') return
    if (!admitted) { await finalizeTaskSet(deps, id); return }
    if ('blocked' in admitted) throw new TaskSetBlocked(admitted.blocked)
    if (admitted.attempt.status !== 'settling'
      && !await runHasCurrentStartOccurrence(deps.prisma, admitted.attempt.runId)) {
      const previous = await deps.prisma.run.findUniqueOrThrow({
        where: { id: admitted.attempt.runId }, select: { startedAt: true },
      })
      if (!previous.startedAt) throw new TaskSetBlocked('independent_run_admission_required')
    } else {
      await assertContributingRunAuthority(deps, admitted.attempt.runId)
    }
    claim = admitted
    await withRunExecutorFence(claim.attempt.runId, async () => {
      // A task set's pause and cancel set the attempt run's `cancel_requested_at`;
      // the claim admits it so the attempt settles (`TaskSetWait('paused')`)
      // under this claim instead of being left unclaimed.
      const publishers = await prepareNestedEventPublishers(deps, admitted.attempt.runId)
      const execution = await claimRunForExecution(deps.prisma, admitted.attempt.runId, { cancelRequested: 'admit' }, publishers)
      if (!execution.claimed) return
      const heartbeat = startExecutorHeartbeat(deps.prisma, admitted.attempt.runId)
      try {
        let outcome: Outcome
        try {
          if (!await runHasCurrentStartOccurrence(deps.prisma, admitted.attempt.runId)) {
            throw new TaskSetBlocked('independent_run_admission_required')
          }
          await validateRunExecutionOrigin(deps.prisma, admitted.attempt.runId,
            AuthorizedActionContextSchema.parse(admitted.set.launchOrigin),
            { agentId: admitted.set.executionAgentId, threadId: admitted.set.executionThreadId })
          await authorize()
          if (admitted.attempt.status === 'settling') {
            outcome = PendingOutcomeSchema.parse(admitted.attempt.pendingOutcome)
          } else {
            if (['paused', 'cancelled'].includes(admitted.set.status)) throw new TaskSetWait('paused')
            if (!await runHasCurrentStartOccurrence(deps.prisma, admitted.attempt.runId)) {
              throw new TaskSetBlocked('independent_run_admission_required')
            }
            outcome = await processTaskSetItem({
              ...deps,
              searchTools: deps.searchTools ?? ((entry, context) => buildTaskSetSearchTools(deps, entry, context)),
            }, admitted, execution.token, execution.priorStatus, signal)
            await authorize()
          }
        } catch (error) {
          if (error instanceof RunFencedError || signal?.aborted) throw error
          outcome = classify(error)
        }
        await settleTaskSetItem(deps, admitted, execution.token, outcome)
      } finally { heartbeat.stop() }
    })
  } catch (error) {
    if (error instanceof RunFencedError || signal?.aborted) return
    if (claim) throw error // failed database commits must replay; never advance on an uncertain commit
    await changeTaskSetHealth(deps.prisma, id, { ...classify(error), expectedRevision })
  }
}
