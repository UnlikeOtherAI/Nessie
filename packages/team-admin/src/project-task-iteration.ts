import type { PrismaClient } from '@prisma/client'

import { projectTaskInclude, type ProjectTaskRecord } from './project-task-records.js'
import { mapProjectTaskWithCount } from './task-attachments.js'
import { lockTaskRowsThenProject, type TaskHierarchyError } from './task-hierarchy.js'

/**
 * Put a ticket in a sprint, or take it out — the Backlog's sprint select and
 * the Personal Assistant's `ticket_iteration_set`. An epic is in no sprint
 * (docs/standards/ticket-types-and-epics.md, H8): its own points would count
 * its tickets' work twice, so it is refused `EPIC_NOT_IN_ITERATION`.
 */
export const setProjectTaskIteration = async (
  prisma: PrismaClient,
  input: { taskId: string; organizationId: string; iterationId: string | null },
): Promise<ProjectTaskRecord | { error: 'NOT_FOUND' | 'ITERATION_NOT_FOUND' } | TaskHierarchyError> => {
  const existing = await prisma.task.findFirst({
    where: { id: input.taskId, organizationId: input.organizationId },
    select: { id: true, projectId: true },
  })
  if (!existing) return { error: 'NOT_FOUND' }
  if (input.iterationId) {
    const iteration = await prisma.iteration.findFirst({
      where: {
        id: input.iterationId,
        organizationId: input.organizationId,
        projectId: existing.projectId ?? undefined,
      },
      select: { id: true },
    })
    if (!existing.projectId || !iteration) return { error: 'ITERATION_NOT_FOUND' }
  }
  const task = await prisma.$transaction(async (tx) => {
    // An epic is in no sprint (H8): asked under the ticket's row and project
    // locks, so a ticket made an epic meanwhile is refused, never planned.
    if (input.iterationId && existing.projectId) {
      await lockTaskRowsThenProject(tx, [existing.id], existing.projectId)
      const ticket = await tx.task.findUnique({
        where: { id: existing.id },
        select: { type: { select: { role: true } } },
      })
      if (ticket?.type?.role === 'epic') return null
    }
    return tx.task.update({
      where: { id: existing.id },
      data: { iterationId: input.iterationId },
      include: projectTaskInclude,
    })
  })
  return task ? mapProjectTaskWithCount(prisma, task) : { error: 'EPIC_NOT_IN_ITERATION', field: 'iterationId' }
}
