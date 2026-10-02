import { Prisma, type PrismaClient } from '@prisma/client'
import { compareEpicChildren, type ReorderEpicColumnBody, type ReorderEpicColumnResult } from '@nessie/schemas'
import { boardTaskPoolWhere, resolveBoardPlacement, resolveTaskHomeBoard, writeBoardColumnOrder } from './board-placement.js'
import { findAccessibleTask, type TaskActor } from './task-access.js'
import type { ParentReadable } from './task-hierarchy.js'
import { withLockedBoardTaskPool } from './board-order-transaction.js'

export type EpicColumnOrderError = {
  error: 'NOT_FOUND' | 'COLUMN_NOT_FOUND' | 'BOARD_ARCHIVED' | 'GROUP_CHANGED' | 'GROUP_TARGET_INVALID'
}
class Refusal extends Error {
  constructor(readonly result: EpicColumnOrderError) { super(result.error) }
}
const refuse = (error: EpicColumnOrderError['error']): never => { throw new Refusal({ error }) }
const select = {
  id: true, status: true, archivedAt: true, updatedAt: true, parentTaskId: true, parentPosition: true,
  type: { select: { role: true } },
} satisfies Prisma.TaskSelect

/**
 * Reorder an epic's projection without changing parentage, sibling order or status.
 * All board rows are discovered and locked before the project; late arrivals retry.
 * Hidden rows participate only in placement, and are never returned to the caller.
 */
export const reorderEpicInColumn = async (
  prisma: PrismaClient, actor: TaskActor, input: ReorderEpicColumnBody & { taskId: string },
  options: { isReadable: ParentReadable },
): Promise<ReorderEpicColumnResult | EpicColumnOrderError> => {
  for (const id of [input.taskId, input.beforeTaskId].filter((id): id is string => Boolean(id))) {
    if (!(await findAccessibleTask(prisma, actor, id)) || !(await options.isReadable(id))) return { error: 'NOT_FOUND' }
  }
  const epic = await findAccessibleTask(prisma, actor, input.taskId)
  if (!epic?.projectId || input.taskId === input.beforeTaskId) return { error: 'GROUP_TARGET_INVALID' }
  const home = await resolveTaskHomeBoard(prisma, epic)
  if (!home) return { error: 'NOT_FOUND' }
  const projectId = epic.projectId
  const scope = { projectId, organizationId: actor.organizationId }
  try {
    return await withLockedBoardTaskPool(prisma, { ...scope, taskId: epic.id, boardId: home.id }, async (tx) => {
      const board = await tx.board.findFirst({
        where: { id: home.id, projectId, organizationId: actor.organizationId },
        select: { id: true, isDefault: true, archivedAt: true,
          columns: { select: { id: true, category: true, position: true } } },
      })
      if (!board) return refuse('NOT_FOUND')
      if (board.archivedAt) return refuse('BOARD_ARCHIVED')
      if (!board.columns.some((column) => column.id === input.columnId)) return refuse('COLUMN_NOT_FOUND')
      const tasks = await tx.task.findMany({ where: { ...scope, ...boardTaskPoolWhere(board) }, select,
        orderBy: [{ updatedAt: 'desc' }, { id: 'asc' }] })
      const source = tasks.find((task) => task.id === epic.id)
      if (!source || source.type?.role !== 'epic' || source.parentTaskId) return refuse('GROUP_TARGET_INVALID')
      const pins = await tx.taskBoardPlacement.findMany({
        where: { boardId: board.id }, select: { taskId: true, columnId: true, position: true },
      })
      const pinById = new Map(pins.map((pin) => [pin.taskId, pin]))
      const placement = (task: typeof tasks[number]) =>
        resolveBoardPlacement(task, board.columns, pinById.get(task.id))
      const active = tasks.filter((task) => placement(task) !== null)
      const populated = new Set(active.filter((task) => task.parentTaskId).map((task) => task.parentTaskId))
      const columnTasks = active.filter((task) => placement(task)?.columnId === input.columnId
        && !(task.type?.role === 'epic' && populated.has(task.id)))
      columnTasks.sort((a, b) => (placement(a)?.position ?? Infinity) - (placement(b)?.position ?? Infinity))
      const blocks = new Map<string, typeof tasks>()
      for (const task of columnTasks) {
        const key = task.parentTaskId ?? task.id
        blocks.set(key, [...(blocks.get(key) ?? []), task])
      }
      const moved = blocks.get(epic.id)
      if (!moved) return refuse('COLUMN_NOT_FOUND')
      const target = input.beforeTaskId ? tasks.find((task) => task.id === input.beforeTaskId) : null
      const beforeKey = target?.parentTaskId ?? input.beforeTaskId
      if (beforeKey === epic.id || (beforeKey && !blocks.has(beforeKey))) return refuse('GROUP_TARGET_INVALID')
      const keys = [...blocks.keys()].filter((id) => id !== epic.id)
      const index = beforeKey ? keys.indexOf(beforeKey) : keys.length
      keys.splice(index, 0, epic.id)
      const ordered = keys.flatMap((id) => {
        const block = blocks.get(id)!
        return (block[0]?.parentTaskId ? block.sort(compareEpicChildren) : block).map((task) => task.id)
      })
      await writeBoardColumnOrder(tx, board.id, input.columnId, ordered)
      return { taskId: epic.id, columnId: input.columnId, projectId }
    })
  } catch (error) {
    if (error instanceof Refusal) return error.result
    throw error
  }
}
