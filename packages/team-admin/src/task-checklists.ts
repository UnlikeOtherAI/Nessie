import { randomUUID } from 'node:crypto'
import { Prisma, type PrismaClient } from '@prisma/client'
import {
  CreateTaskChecklistBodySchema, EditTaskChecklistBodySchema, parseTaskId,
  type CreateTaskChecklistBody, type EditTaskChecklistBody, type TaskChecklistRecord,
} from '@nessie/schemas'

import { findAccessibleTask, taskEventAuthorship, type TaskActor } from './task-access.js'
import { lockTicketForWork } from './ticket-work-lock.js'

const include = { steps: { orderBy: { sequence: 'asc' as const } } } satisfies Prisma.TaskChecklistInclude
type Row = Prisma.TaskChecklistGetPayload<{ include: typeof include }>
export type TaskChecklistError = { error: 'NOT_FOUND' | 'CHECKLIST_NOT_FOUND' | 'CHECKLIST_EXISTS'
  | 'CHECKLIST_STEP_NOT_FOUND' | 'CHECKLIST_ORDER_INVALID' | 'CHECKLIST_LIMIT' }
const present = (row: Row): TaskChecklistRecord => ({
  id: row.id, taskId: parseTaskId(row.taskId), title: row.title,
  steps: row.steps.map((step) => ({
    id: step.id, key: step.key, title: step.title, instructions: step.instructions,
    completedAt: step.completedAt?.toISOString() ?? null, result: step.result,
  })),
})

/** All entry points ask the task's selected-team entitlement, never an agent's private stores. */
export const getTaskChecklist = async (
  prisma: PrismaClient, actor: TaskActor, taskId: string,
): Promise<{ checklist: TaskChecklistRecord | null; projectId: string | null } | TaskChecklistError> => {
  const task = await findAccessibleTask(prisma, actor, taskId)
  if (!task) return { error: 'NOT_FOUND' }
  const row = await prisma.taskChecklist.findUnique({ where: { taskId }, include })
  return { checklist: row ? present(row) : null, projectId: task.projectId }
}

// Two phases avoid collisions with the unique (checklistId, sequence) index.
const reorder = async (tx: Prisma.TransactionClient, steps: Row['steps'], keys: string[]) => {
  for (const [sequence, key] of keys.entries()) {
    await tx.taskChecklistStep.update({ where: { id: steps.find((step) => step.key === key)!.id },
      data: { sequence: -sequence - 1 } })
  }
  for (const [sequence, key] of keys.entries()) {
    await tx.taskChecklistStep.update({ where: { id: steps.find((step) => step.key === key)!.id },
      data: { sequence } })
  }
}

/** One transactional writer for REST, paired MCP and the agent's Checklist tools. */
export const writeTaskChecklist = async (
  prisma: PrismaClient, actor: TaskActor,
  input: { taskId: string; change: ({ action: 'create' } & CreateTaskChecklistBody) | EditTaskChecklistBody },
): Promise<{ checklist: TaskChecklistRecord | null; projectId: string | null } | TaskChecklistError> => {
  const change = input.change.action === 'create'
    ? { action: 'create' as const, ...CreateTaskChecklistBodySchema.parse(input.change) }
    : EditTaskChecklistBodySchema.parse(input.change)
  const task = await findAccessibleTask(prisma, actor, input.taskId)
  if (!task) return { error: 'NOT_FOUND' }
  return prisma.$transaction(async (tx) => {
    await lockTicketForWork(tx, task.id)
    const row = await tx.taskChecklist.findUnique({ where: { taskId: task.id }, include })
    if (change.action === 'create') {
      if (row) return { error: 'CHECKLIST_EXISTS' }
      await tx.taskChecklist.create({ data: {
        organizationId: actor.organizationId, taskId: task.id, title: change.title,
        createdByUserId: actor.userId,
        steps: { create: change.steps.map((step, sequence) => ({ ...step, sequence, key: randomUUID() })) },
      } })
    } else {
      if (!row) return { error: 'CHECKLIST_NOT_FOUND' }
      switch (change.action) {
        case 'rename':
          await tx.taskChecklist.update({ where: { id: row.id }, data: { title: change.title } })
          break
        case 'add':
          if (row.steps.length >= 200) return { error: 'CHECKLIST_LIMIT' }
          await tx.taskChecklistStep.create({ data: {
            checklistId: row.id, key: randomUUID(), sequence: row.steps.length,
            title: change.title, instructions: change.instructions,
          } })
          break
        case 'update': {
          const step = row.steps.find((entry) => entry.key === change.stepKey)
          if (!step) return { error: 'CHECKLIST_STEP_NOT_FOUND' }
          const { title, instructions, result, completed } = change
          await tx.taskChecklistStep.update({ where: { id: step.id }, data: {
            ...(title === undefined ? {} : { title }), ...(instructions === undefined ? {} : { instructions }),
            ...(result === undefined ? {} : { result }),
            ...(completed === undefined ? {} : { completedAt: completed ? step.completedAt ?? new Date() : null }),
          } })
          break
        }
        case 'reorder':
          if (change.stepKeys.length !== row.steps.length || new Set(change.stepKeys).size !== row.steps.length
            || change.stepKeys.some((key) => !row.steps.some((step) => step.key === key))) {
            return { error: 'CHECKLIST_ORDER_INVALID' }
          }
          await reorder(tx, row.steps, change.stepKeys)
          break
        case 'remove': {
          const step = row.steps.find((entry) => entry.key === change.stepKey)
          if (!step) return { error: 'CHECKLIST_STEP_NOT_FOUND' }
          await tx.taskChecklistStep.delete({ where: { id: step.id } })
          const remaining = row.steps.filter((entry) => entry.id !== step.id)
          await reorder(tx, remaining, remaining.map((entry) => entry.key))
          break
        }
        case 'delete':
          await tx.taskChecklist.delete({ where: { id: row.id } })
          break
      }
    }
    await tx.taskEvent.create({ data: {
      taskId: task.id, eventType: 'checklist_updated',
      payload: { ...taskEventAuthorship(actor), action: change.action,
        ...('stepKey' in change ? { stepKey: change.stepKey } : {}) },
    } })
    const updated = await tx.taskChecklist.findUnique({ where: { taskId: task.id }, include })
    return { checklist: updated ? present(updated) : null, projectId: task.projectId }
  })
}
