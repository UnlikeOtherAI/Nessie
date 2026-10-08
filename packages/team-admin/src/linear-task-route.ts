import type { Prisma } from '@prisma/client'
import { projectOwningTeamId } from '@nessie/db'
import { linearIssueDestination, type LinearBoardConfig } from '@nessie/schemas'
import { hasUnsettledTicketPublications } from './ticket-publication-route-fence.js'
import { applyTicketWorkLeftBoard } from './ticket-work-teardown.js'
import { sourceEventAuthorship } from './board-source-apply-events.js'
import { detachForBoardMove } from './task-hierarchy.js'
import { rehomeTaskLabels } from './task-labels.js'
import { rehomeTaskType } from './task-type-rehome.js'
import { rehomeLinearTaskFields } from './linear-source-fields.js'
import { resolveTaskHomeBoard } from './board-placement.js'

/** Caller holds the canonical task and sorted old/new project locks, with live destination grants. */
export const rehomeLinearTask = async (
  tx: Prisma.TransactionClient,
  input: { organizationId: string; sourceId: string; taskId: string; config: LinearBoardConfig;
    externalProjectId: string | null; providerUserId: string | null },
): Promise<boolean> => {
  const route = linearIssueDestination(input.config, input.externalProjectId)
  const task = await tx.task.findFirst({ where: { id: input.taskId, organizationId: input.organizationId },
    select: { projectId: true, boardId: true, assigneeAgentId: true } })
  if (!task?.projectId) throw new Error('LINEAR_TICKET_SCOPE_CHANGED')
  const home = await resolveTaskHomeBoard(tx, task)
  const sameHome = route && task.projectId === route.projectId && home?.id === route.boardId
  if (sameHome && !route.archived) {
    // Null already means the default board. Make the source pin explicit without ending unchanged work.
    if (task.boardId === null) await tx.task.update({ where: { id: input.taskId }, data: { boardId: route.boardId } })
    return false
  }
  if (await hasUnsettledTicketPublications(tx, { organizationId: input.organizationId, taskIds: [input.taskId] })) {
    throw new Error('LINEAR_PUBLICATION_PENDING')
  }
  const authorship = sourceEventAuthorship(input.sourceId)
  if (!route || sameHome && route.archived) {
    // Excluded/inactive provider routes retain canonical history; their old local worker has no live grant.
    await applyTicketWorkLeftBoard(tx, { taskId: input.taskId, by: authorship.by })
    await tx.task.update({ where: { id: input.taskId }, data: {
      assigneeAgentId: null, assigneeUserId: input.providerUserId } })
    await tx.taskExternalLink.update({ where: { taskId: input.taskId }, data: { localAgentAssignment: false } })
    return false
  }
  const target = await tx.board.findFirst({ where: { id: route.boardId, projectId: route.projectId,
    organizationId: input.organizationId, managedSourceId: input.sourceId, archivedAt: null },
  select: { id: true, projectId: true, organizationId: true } })
  const teamId = await projectOwningTeamId(tx, task.projectId)
  if (!target || !teamId || await projectOwningTeamId(tx, target.projectId) !== teamId) {
    throw new Error('LINEAR_DESTINATION_CHANGED')
  }
  await detachForBoardMove(tx, { taskId: input.taskId, projectId: task.projectId,
    scope: { organizationId: input.organizationId, projectId: task.projectId }, authorship })
  await applyTicketWorkLeftBoard(tx, { taskId: input.taskId, by: authorship.by })
  await rehomeLinearTaskFields(tx, { ...input, fromProjectId: task.projectId, projectId: target.projectId })
  await tx.taskBoardPlacement.deleteMany({ where: { taskId: input.taskId } })
  await tx.task.update({ where: { id: input.taskId }, data: { projectId: target.projectId, boardId: target.id,
    iterationId: null, assigneeAgentId: null, assigneeUserId: input.providerUserId } })
  await rehomeTaskType(tx, { id: input.taskId }, target, authorship)
  await rehomeTaskLabels(tx, { id: input.taskId }, target, authorship.by)
  await tx.taskExternalLink.update({ where: { taskId: input.taskId }, data: { localAgentAssignment: false } })
  await tx.taskEvent.create({ data: { taskId: input.taskId, eventType: 'source_route_changed', payload: {
    ...authorship, fromProjectId: task.projectId, fromBoardId: task.boardId,
    toProjectId: target.projectId, toBoardId: target.id,
  } } })
  return true
}

/** Exact state pins render All and the canonical home; neither changes task ownership. */
export const reconcileLinearTaskPlacements = async (
  tx: Prisma.TransactionClient,
  input: { taskId: string; sourceId: string; config: LinearBoardConfig;
    externalProjectId: string | null; stateId: string },
): Promise<void> => {
  const route = linearIssueDestination(input.config, input.externalProjectId)
  const task = await tx.task.findUnique({ where: { id: input.taskId }, select: { projectId: true, boardId: true } })
  const boards = route && route.projectId === task?.projectId && route.boardId === task.boardId
    ? [route.boardId, input.config.aggregateBoardId] : []
  await tx.taskBoardPlacement.deleteMany({ where: { taskId: input.taskId, sourceId: input.sourceId,
    ...(boards.length ? { boardId: { notIn: boards } } : {}) } })
  for (const boardId of boards) {
    const column = await tx.boardColumn.findFirst({ where: { boardId,
      stateBindings: { array_contains: [{ sourceId: input.sourceId, externalStateId: input.stateId }] } },
    select: { id: true } })
    if (!column) throw new Error('LINEAR_WORKFLOW_CHANGED')
    await tx.taskBoardPlacement.upsert({ where: { taskId_boardId: { taskId: input.taskId, boardId } },
      create: { taskId: input.taskId, boardId, columnId: column.id, sourceId: input.sourceId, position: 0 },
      update: { columnId: column.id, sourceId: input.sourceId } })
  }
}
