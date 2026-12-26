import type { Prisma } from '@prisma/client'
import { enqueueQueueJob, lockRunTriggerContributors, selectedTeamIdOf, IndependentRunAdmissionError } from '@nessie/db'
import {
  TaskSetActionSchema, TaskSetProcessorSchema, type AuthorizedActionContext, type TaskSetAction,
} from '@nessie/schemas'
import { auditTaskSetMutation, getTaskSetForActor, TaskSetError, taskSetJson } from './task-set-access.js'
import { lockTaskSet } from './task-set-items.js'
import { resolveTaskSetProcessor, type TaskSetModelDeps } from './task-set-processors.js'
import { taskSetRecord } from './task-set-read.js'
import { recordManualStartDelivery } from './manual-trigger-delivery.js'

export const enqueueTaskSet = async (tx: Prisma.TransactionClient, id: string, revision: number, delayMs = 0) =>
  enqueueQueueJob(tx, {
    topic: 'task_set.execute', payload: { taskSetId: id, revision },
    idempotencyKey: `task-set:${id}:${revision}`, maxAttempts: 10, delayMs,
  })

export const controlTaskSetForActor = async (
  deps: TaskSetModelDeps, actor: AuthorizedActionContext, id: string, raw: TaskSetAction,
  manualActionKey?: string,
  invocation?: { runId: string; agentId: string; toolCallId: string | null },
) => {
  const action = TaskSetActionSchema.parse(raw)
  const previous = await getTaskSetForActor(deps.prisma, actor, id)
  const processor = previous.status !== 'completed' && ['start', 'resume', 'retry'].includes(action.action)
    ? await resolveTaskSetProcessor(deps, actor, TaskSetProcessorSchema.parse(previous.processor)) : null
  return deps.prisma.$transaction(async (tx) => {
    await lockTaskSet(tx, id)
    const set = await tx.taskSet.findUniqueOrThrow({ where: { id } })
    const processorPin = set.processorPin ?? (processor ? taskSetJson(processor.pin) : null)
    const receipt = !invocation && (processor || (action.action === 'start' && manualActionKey))
      && actor.actor.actorType === 'user' && actor.actor.actorId === set.ownerUserId
      ? await recordManualStartDelivery(tx, actor, { agentId: set.executionAgentId }, {
        kind: `task_set_${action.action}`, subjectId: id,
        actionKey: manualActionKey ?? `${actor.actionContext.requestId}:${set.revision}`,
        binding: { processor: set.processor, processorPin },
      })
      : undefined
    if (receipt?.replay) return taskSetRecord(set)
    if (processor && set.revision !== previous.revision) {
      throw new TaskSetError('TASK_SET_BUSY', 'The batch job changed before it could start. Try again.')
    }
    let parent: Prisma.InputJsonObject | undefined
    if (processor && !receipt) {
      const denied = () => new TaskSetError('TASK_SET_PARENT_REQUIRED',
        'Starting this batch job requires an authorized agent run or its owner.', 403)
      if (!invocation || invocation.agentId !== actor.actionContext.agentId
        || (actor.actor.actorType !== 'user' && actor.actor.actorType !== 'agent')
        || (actor.actor.actorType === 'user' && actor.actor.actorId !== set.ownerUserId)
        || (actor.actor.actorType === 'agent' && invocation.agentId !== actor.actor.actorId)) throw denied()
      const teamId = selectedTeamIdOf(actor.tenant)
      const [proof] = await tx.$queryRaw<{ allowed: boolean }[]>`
        SELECT launch_task_set_parent_is_authorized(
          ${set.id}::uuid, run.id, ${invocation.agentId}::uuid, ${teamId}::uuid
        ) AS allowed
        FROM runs run WHERE run.id = ${invocation.runId}::uuid AND run.status = 'running'
          AND run.cancel_requested_at IS NULL
        FOR NO KEY UPDATE
      `
      if (!proof?.allowed) throw denied()
      try {
        await lockRunTriggerContributors(tx, invocation.runId)
      } catch (error) {
        if (error instanceof IndependentRunAdmissionError) throw denied()
        throw error
      }
      parent = {
        parentRunId: invocation.runId, parentAgentId: invocation.agentId, toolCallId: invocation.toolCallId,
        executionAgentId: set.executionAgentId, ownerUserId: set.ownerUserId, teamId,
        processor: set.processor, processorPin,
      }
    }
    const now = new Date()
    if (set.status === 'completed' && action.action === 'retry' && set.deliveryStatus === 'blocked') {
      const updated = await tx.taskSet.update({ where: { id }, data: {
        deliveryStatus: 'pending', reason: null, revision: { increment: 1 }, nextAttemptAt: now,
      } })
      await enqueueTaskSet(tx, id, updated.revision)
      await auditTaskSetMutation(tx, actor, id, 'delivery_retried')
      return taskSetRecord(updated)
    }
    if (['completed', 'cancelled'].includes(set.status)) {
      throw new TaskSetError('TASK_SET_FINISHED', 'This batch job is finished. Create a new batch job to process it again.')
    }
    let status = set.status
    if (action.action === 'pause' || action.action === 'cancel') {
      status = action.action === 'pause' ? 'paused' : 'cancelled'
      if (set.currentItemId) {
        const item = await tx.taskSetItem.findUnique({ where: { id: set.currentItemId } })
        const attempt = item?.currentAttemptId
          ? await tx.taskSetAttempt.findUnique({ where: { id: item.currentAttemptId } }) : null
        if (attempt) await tx.run.updateMany({
          where: { id: attempt.runId, status: { in: ['pending', 'running'] } },
          data: { cancelRequestedAt: now, cancelRequestedByUserId: set.ownerUserId },
        })
      }
    } else if (action.action === 'skip') {
      if (set.currentItemId) throw new TaskSetError('TASK_SET_BUSY', 'Wait for the active processor to stop.')
      const item = await tx.taskSetItem.findFirst({ where: {
        taskSetId: id, sequence: set.nextSequence, ...(action.itemId ? { id: action.itemId } : {}),
      } })
      if (!item || item.status === 'completed') throw new TaskSetError('TASK_SET_SKIP', 'Only the next unfinished item can be skipped.')
      await tx.taskSetItem.update({ where: { id: item.id }, data: {
        status: 'skipped', reason: 'Skipped explicitly', statusChangedAt: now,
      } })
      await tx.taskSet.update({ where: { id }, data: {
        nextSequence: { increment: 1 }, skippedItems: { increment: 1 },
      } })
      status = 'paused'
    } else {
      if (set.currentItemId) throw new TaskSetError('TASK_SET_BUSY', 'Wait for the active processor to stop.')
      if (action.action === 'start' && !['draft', 'ready'].includes(set.status)) {
        throw new TaskSetError('TASK_SET_ALREADY_STARTED', 'Use Resume to continue this batch job.')
      }
      if (action.action !== 'start' && !['paused', 'blocked', 'waiting'].includes(set.status)) {
        throw new TaskSetError('TASK_SET_NOT_PAUSED', 'This batch job is already processing.')
      }
      if (!set.source && set.totalItems === 0) throw new TaskSetError('TASK_SET_EMPTY', 'Add tasks before starting.')
      if (action.action === 'retry') {
        const item = await tx.taskSetItem.findFirst({ where: { taskSetId: id, sequence: set.nextSequence } })
        if (action.itemId && item?.id !== action.itemId) {
          throw new TaskSetError('TASK_SET_RETRY', 'Only the next unfinished item can be retried.')
        }
        if (item) await tx.taskSetItem.update({ where: { id: item.id }, data: {
          status: 'pending', retryBase: item.attempts, reason: null, statusChangedAt: now,
        } })
      }
      status = set.source && !set.inputClosedAt ? 'importing' : 'running'
    }
    const updated = await tx.taskSet.update({ where: { id }, data: {
      status, statusChangedAt: now, reason: null, offlineSince: null,
      ...(processor ? { capacityKey: processor.capacityKey } : {}),
      ...(processorPin && set.processorPin === null ? { processorPin } : {}),
      ...(receipt ? { launchOrigin: taskSetJson({
        actor: { actorType: 'user', actorId: actor.actor.actorId }, tenant: actor.tenant,
        actionContext: { requestId: actor.actionContext.requestId, effectiveUserId: actor.actor.actorId,
          ...(actor.actionContext.uoaIdentity ? { uoaIdentity: actor.actionContext.uoaIdentity } : {}) },
      }) } : {}),
      revision: { increment: 1 }, nextAttemptAt: now,
      ...(status === 'running' && !set.inputClosedAt ? { inputClosedAt: now } : {}),
    } })
    if (['running', 'importing'].includes(status)) await enqueueTaskSet(tx, id, updated.revision)
    await auditTaskSetMutation(tx, actor, id, action.action, receipt?.triggerDeliveryId,
      receipt || parent ? { ...parent, launchRevision: updated.revision } : undefined)
    return taskSetRecord(updated)
  })
}
