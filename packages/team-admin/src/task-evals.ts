import type { Prisma, PrismaClient, TaskEval } from '@prisma/client'
import {
  EditTaskEvalsBodySchema, LiveVerificationEvalSchema, parseTaskId,
  TASK_EVAL_LIMIT, TaskEvalLinkSchema, taskEvalProgress,
  type EditTaskEvalsBody, type TaskEvalRecord, type TaskEvalsRecord,
} from '@nessie/schemas'

import { findAccessibleTask, taskEventAuthorship, type TaskActor } from './task-access.js'
import { recordTaskEvent } from './task-event-dispatch.js'
import { canModifyProject } from './resource-authority.js'
import { canManageLiveVerification } from './ticket-live-verification-authority.js'
import { lockTicketForWork } from './ticket-work-lock.js'

export type TaskEvalsError = { error: 'NOT_FOUND' | 'EVAL_NOT_FOUND' | 'EVAL_ORDER_INVALID' | 'EVAL_LIMIT' | 'LIVE_EVAL_PERSON_REQUIRED' | 'LIVE_EVAL_REOPEN_REQUIRED' }
export type TaskEvalsOutcome = { evals: TaskEvalsRecord; projectId: string | null } | TaskEvalsError

const orderBy = { sequence: 'asc' } as const

/** A stored link that no longer validates (hand-written or older) is left out rather than failing the read. */
const links = (value: Prisma.JsonValue): TaskEvalRecord['links'] => Array.isArray(value)
  ? value.flatMap((entry) => {
    const parsed = TaskEvalLinkSchema.safeParse(entry)
    return parsed.success ? [parsed.data] : []
  })
  : []

const present = (taskId: string, rows: TaskEval[]): TaskEvalsRecord => ({
  taskId: parseTaskId(taskId),
  evals: rows.map((row) => ({
    id: row.id, title: row.title, description: row.description, links: links(row.links),
    liveVerification: LiveVerificationEvalSchema.safeParse(row.liveVerification).data,
    checked: row.checkedAt !== null, checkedAt: row.checkedAt?.toISOString() ?? null,
  })),
  progress: taskEvalProgress(rows),
})

/**
 * A ticket's evals for a door that has already applied the ticket's own read
 * policy (the REST and MCP ticket reads): whoever may read the ticket's
 * description may read how it is judged done.
 */
export const readTaskEvals = async (
  prisma: Pick<PrismaClient, 'taskEval'>, taskId: string,
): Promise<TaskEvalsRecord> =>
  present(taskId, await prisma.taskEval.findMany({ where: { taskId }, orderBy }))

/** The agents' read: the ticket's selected-team entitlement first, as Checklist does. */
export const getTaskEvals = async (
  prisma: PrismaClient, actor: TaskActor, taskId: string,
): Promise<TaskEvalsOutcome> => {
  const task = await findAccessibleTask(prisma, actor, taskId)
  if (!task) return { error: 'NOT_FOUND' }
  return { evals: await readTaskEvals(prisma, task.id), projectId: task.projectId }
}

// Two phases avoid collisions with the unique (taskId, sequence) index.
const resequence = async (tx: Prisma.TransactionClient, ids: readonly string[]) => {
  for (const [sequence, id] of ids.entries()) {
    await tx.taskEval.update({ where: { id }, data: { sequence: -sequence - 1 } })
  }
  for (const [sequence, id] of ids.entries()) {
    await tx.taskEval.update({ where: { id }, data: { sequence } })
  }
}

/**
 * The one writer for REST, paired MCP and the agents' ticket tools. It locks
 * the ticket, applies one change and records `evals_updated` history in the
 * same transaction. Ticking an eval never moves the ticket: a ticket goes to
 * Done with its evals unticked if a person says so.
 */
export const writeTaskEvals = async (
  prisma: PrismaClient, actor: TaskActor, input: { taskId: string; change: EditTaskEvalsBody },
  transaction?: Prisma.TransactionClient,
): Promise<TaskEvalsOutcome> => {
  const change = EditTaskEvalsBodySchema.parse(input.change)
  const task = await findAccessibleTask(transaction ?? prisma, actor, input.taskId)
  if (!task) return { error: 'NOT_FOUND' }
  const write = async (tx: Prisma.TransactionClient): Promise<TaskEvalsOutcome> => {
    await lockTicketForWork(tx, task.id)
    // Reach is asked again under the lock: a move or a sync may have taken the
    // ticket out of the caller's projects while this write waited for it.
    const locked = await findAccessibleTask(tx, actor, task.id)
    if (!locked) return { error: 'NOT_FOUND' }
    const rows = await tx.taskEval.findMany({ where: { taskId: task.id }, orderBy })
    const target = 'evalId' in change ? rows.find((row) => row.id === change.evalId) : undefined
    const newLiveCriterion = 'liveVerification' in change && change.liveVerification && !target?.liveVerification
    if (newLiveCriterion && (!actor.userId || !locked.projectId
      || !await canModifyProject(tx, { ...actor, userId: actor.userId }, locked.projectId))) {
      return { error: 'LIVE_EVAL_PERSON_REQUIRED' }
    }
    if (target?.liveVerification && change.action !== 'reorder'
      && !await canManageLiveVerification(tx, actor)) return { error: 'LIVE_EVAL_PERSON_REQUIRED' }
    if ((target?.liveVerification || ('liveVerification' in change && change.liveVerification))
      && await tx.task.count({ where: { id: task.id, status: 'done' } })) {
      return { error: 'LIVE_EVAL_REOPEN_REQUIRED' }
    }
    switch (change.action) {
      case 'add':
        if (rows.length >= TASK_EVAL_LIMIT) return { error: 'EVAL_LIMIT' }
        await tx.taskEval.create({ data: {
          taskId: task.id, organizationId: actor.organizationId, sequence: rows.length,
          title: change.title, description: change.description, links: change.links,
          checkedAt: change.checked ? new Date() : null, liveVerification: change.liveVerification,
        } })
        break
      case 'update': {
        if (!target) return { error: 'EVAL_NOT_FOUND' }
        const { title, description, links: nextLinks, checked, liveVerification } = change
        await tx.taskEval.update({ where: { id: target.id }, data: {
          ...(liveVerification === undefined ? {} : { liveVerification }),
          ...(title === undefined ? {} : { title }),
          ...(description === undefined ? {} : { description }),
          ...(nextLinks === undefined ? {} : { links: nextLinks }),
          // Ticking an already ticked eval keeps when it was first ticked.
          ...(checked === undefined ? {} : { checkedAt: checked ? target.checkedAt ?? new Date() : null }),
        } })
        break
      }
      case 'reorder':
        if (change.evalIds.length !== rows.length || new Set(change.evalIds).size !== rows.length
          || change.evalIds.some((id) => !rows.some((row) => row.id === id))) {
          return { error: 'EVAL_ORDER_INVALID' }
        }
        await resequence(tx, change.evalIds)
        break
      case 'remove':
        if (!target) return { error: 'EVAL_NOT_FOUND' }
        await tx.taskEval.delete({ where: { id: target.id } })
        await resequence(tx, rows.filter((row) => row.id !== target.id).map((row) => row.id))
        break
    }
    await recordTaskEvent(tx, {
      taskId: task.id,
      eventType: 'evals_updated',
      payload: {
        ...taskEventAuthorship(actor),
        action: change.action,
        ...('evalId' in change ? { evalId: change.evalId } : {}),
        ...('checked' in change && change.checked !== undefined ? { checked: change.checked } : {}),
      },
      scope: { organizationId: actor.organizationId, projectId: locked.projectId },
    })
    const updated = await tx.taskEval.findMany({ where: { taskId: task.id }, orderBy })
    return { evals: present(task.id, updated), projectId: locked.projectId }
  }
  return transaction ? write(transaction) : prisma.$transaction(write)
}

export { checkTicketLiveVerification } from './ticket-live-verification.js'
export { canManageLiveVerification, changeTicketLiveVerificationAuthority } from './ticket-live-verification-authority.js'
export { hasConnectedDelivery, liveVerificationSandboxWhere, readTicketVerification } from './ticket-live-verification-state.js'
export { runSandboxTicketChallenge } from './live-verification-sandbox.js'
