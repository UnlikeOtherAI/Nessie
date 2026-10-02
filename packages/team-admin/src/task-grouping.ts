import { Prisma, type PrismaClient } from '@prisma/client'
import { compareEpicChildren, type GroupTaskBody, type GroupTaskResult } from '@nessie/schemas'

import { resolveTaskHomeBoard } from './board-placement.js'
import { findAccessibleTask, taskEventAuthorship, type TaskActor } from './task-access.js'
import {
  lockTaskRowsThenProject, planTaskHierarchy, recordParentChanged, TaskHierarchyRefusal, type ParentReadable,
  type TaskHierarchyError,
} from './task-hierarchy.js'
import { recordTaskEvent } from './task-event-dispatch.js'

export type TaskGroupingError = TaskHierarchyError | {
  error: 'NOT_FOUND' | 'BOARD_ARCHIVED' | 'EPIC_TYPE_REQUIRED' | 'GROUP_CHANGED' | 'SIBLING_NOT_FOUND'
}
class GroupRefusal extends Error {
  constructor(readonly refusal: TaskGroupingError) { super(refusal.error) }
}
class RetryGroup extends Error {}
const refuse = (error: TaskGroupingError): never => { throw new GroupRefusal(error) }
const hierarchySelect = {
  id: true, organizationId: true, projectId: true, boardId: true, typeId: true,
  parentTaskId: true, parentPosition: true, iterationId: true, status: true, archivedAt: true,
} satisfies Prisma.TaskSelect

/**
 * The board's grouping gesture, including promotion, commits as one write.
 * All sibling rows are locked in id order before the project. A sibling that
 * joined after discovery causes a retry, never a late row lock under the project.
 * Existing hierarchy edits serialize on these same rows/project and use the
 * same H1–H8 judgement. Reindexing preserves every untouched sibling's order,
 * including siblings omitted from the caller's filtered board.
 */
export const groupProjectTask = async (
  prisma: PrismaClient,
  actor: TaskActor,
  input: GroupTaskBody & { taskId: string },
  options: { isReadable: ParentReadable },
): Promise<GroupTaskResult | TaskGroupingError> => {
  const ids = [...new Set(
    [input.taskId, input.parentTaskId, input.beforeTaskId].filter((id): id is string => Boolean(id)),
  )]
  for (const id of ids) {
    if (!(await findAccessibleTask(prisma, actor, id)) || !(await options.isReadable(id))) return { error: 'NOT_FOUND' }
  }
  if (input.parentTaskId === input.taskId) return { error: 'PARENT_NOT_EPIC', field: 'parentTaskId' }
  if (input.beforeTaskId === input.taskId || (!input.parentTaskId && input.beforeTaskId)) {
    return { error: 'SIBLING_NOT_FOUND' }
  }
  const initial = await prisma.task.findUnique({ where: { id: input.taskId }, select: hierarchySelect })
  if (!initial?.projectId) return { error: 'NOT_FOUND' }
  const projectId = initial.projectId
  const authorship = taskEventAuthorship(actor)
  const scope = { organizationId: actor.organizationId, projectId }
  for (let attempt = 0; attempt < 3; attempt += 1) {
    const siblings = input.parentTaskId
      ? await prisma.task.findMany({ where: { parentTaskId: input.parentTaskId }, select: { id: true } })
      : []
    const lockedIds = new Set([...ids, ...siblings.map((row) => row.id)])
    try {
      return await prisma.$transaction(async (tx) => {
        await lockTaskRowsThenProject(tx, [...lockedIds], projectId)
        const ticket = await tx.task.findUnique({ where: { id: input.taskId }, select: hierarchySelect })
        if (!ticket || ticket.projectId !== projectId) return refuse({ error: 'NOT_FOUND' })
        const home = await resolveTaskHomeBoard(tx, ticket)
        if (!home) return refuse({ error: 'NOT_FOUND' })
        const board = await tx.board.findUnique({ where: { id: home.id }, select: { archivedAt: true } })
        if (!board || board.archivedAt) return refuse({ error: 'BOARD_ARCHIVED' })
        let promotedTaskId: string | null = null
        if (input.parentTaskId) {
          const parent = await tx.task.findUnique({ where: { id: input.parentTaskId }, select: hierarchySelect })
          if (!parent || parent.organizationId !== actor.organizationId) return refuse({ error: 'NOT_FOUND' })
          if ((await resolveTaskHomeBoard(tx, parent))?.id !== home.id) {
            return refuse({ error: 'PARENT_OTHER_BOARD', field: 'parentTaskId' })
          }
          // Dropping on a child reorders it in the UI; the server never promotes
          // that child into a second nesting level, even for a forged request.
          if (parent.parentTaskId) return refuse({ error: 'EPIC_CANNOT_HAVE_PARENT', field: 'parentTaskId' })
          if (parent.archivedAt || parent.status === 'failed' || parent.status === 'cancelled') {
            return refuse({ error: 'PARENT_CLOSED', field: 'parentTaskId' })
          }
          const types = await tx.taskType.findMany({
            where: { boardId: home.id, role: 'epic' }, orderBy: [{ position: 'asc' }, { id: 'asc' }],
            select: { id: true, systemNameKey: true },
          })
          const isEpic = types.some((type) => type.id === parent.typeId)
          if (!isEpic) {
            const type = types.find((candidate) => candidate.systemNameKey === 'epic') ?? types[0]
            if (!type) return refuse({ error: 'EPIC_TYPE_REQUIRED' })
            const promotion = await planTaskHierarchy(tx, parent, { typeId: type.id }, 'clear')
            if ('error' in promotion) return refuse(promotion)
            await tx.task.update({ where: { id: parent.id }, data: { typeId: type.id, iterationId: null } })
            await recordTaskEvent(tx, {
              taskId: parent.id, eventType: 'type_changed', scope,
              payload: { ...authorship, from: parent.typeId, to: type.id },
            })
            promotedTaskId = parent.id
          }
        }
        const plan = await planTaskHierarchy(tx, ticket, { parentTaskId: input.parentTaskId }, 'refuse')
        if ('error' in plan) return refuse(plan)
        const current = input.parentTaskId
          ? await tx.task.findMany({
              where: { parentTaskId: input.parentTaskId }, select: { id: true, parentPosition: true },
            })
          : []
        if (current.some((row) => !lockedIds.has(row.id))) throw new RetryGroup()
        const ordered = current.filter((row) => row.id !== ticket.id).sort(compareEpicChildren).map((row) => row.id)
        const before = input.beforeTaskId ? ordered.indexOf(input.beforeTaskId) : ordered.length
        if (before < 0) return refuse({ error: 'SIBLING_NOT_FOUND' })
        if (input.parentTaskId) ordered.splice(before, 0, ticket.id)
        await tx.task.update({
          where: { id: ticket.id },
          data: { parentTaskId: input.parentTaskId, parentPosition: input.parentTaskId ? before : null },
        })
        // One bounded-by-group statement, and no updatedAt churn on siblings.
        if (ordered.length) {
          const values = Prisma.join(ordered.map((id, position) => Prisma.sql`(${id}::uuid, ${position}::int)`))
          await tx.$executeRaw(Prisma.sql`
            UPDATE tasks AS task SET parent_position = ordering.position
            FROM (VALUES ${values}) AS ordering(id, position) WHERE task.id = ordering.id
          `)
        }
        await recordParentChanged(tx, {
          taskId: ticket.id, scope, authorship, from: ticket.parentTaskId, to: input.parentTaskId,
        })
        return {
          taskId: ticket.id, parentTaskId: input.parentTaskId,
          previousParentTaskId: ticket.parentTaskId && await options.isReadable(ticket.parentTaskId)
            ? ticket.parentTaskId : null,
          projectId, promotedTaskId,
        }
      })
    } catch (error) {
      if (error instanceof RetryGroup) continue
      if (error instanceof GroupRefusal || error instanceof TaskHierarchyRefusal) return error.refusal
      throw error
    }
  }
  return { error: 'GROUP_CHANGED' }
}
