import { Prisma } from '@prisma/client'
import type { LinearBoardConfig } from '@nessie/schemas'
import { seedTicketPublication } from './ticket-publication-db-fixture.js'
import { reconcileLinearBoardColumns } from '../src/linear-board-columns.js'
import { reconcileLinearTaskPlacements, rehomeLinearTask } from '../src/linear-task-route.js'
import { lockTicketForWork } from '../src/ticket-work-lock.js'

export const managedFixture = async () => {
  const s = await seedTicketPublication()
  const all = await s.prisma.board.create({ data: { organizationId: s.org.id,
    projectId: s.project.id, name: 'Aggregate', position: 1, managedSourceId: s.source.id } })
  await s.prisma.board.update({ where: { id: s.board.id }, data: {
    managedSourceId: s.source.id, isDefault: true } })
  const config: LinearBoardConfig = { aggregateBoardId: all.id, projectIds: null,
    fallback: { projectId: s.project.id, boardId: s.board.id }, projectRoutes: [] }
  await s.prisma.boardSource.update({ where: { id: s.source.id }, data: { linearBoardConfig: config } })
  await s.prisma.taskExternalLink.update({ where: { taskId: s.task.id }, data: {
    remoteProjectKnown: true, remoteProjectId: null, remoteStateId: 'todo', localAgentAssignment: true } })
  await s.prisma.$transaction(tx => reconcileLinearBoardColumns(tx, { ...s.source, stateMapping: [] }, config,
    { states: [{ id: 'todo', name: 'Todo', suggestedCategory: 'todo' },
      { id: 'canceled', name: 'Canceled', suggestedCategory: 'archived' }], fields: [], members: [] }))
  const mutate = (next: LinearBoardConfig) => s.prisma.$transaction(async tx => {
    await lockTicketForWork(tx, s.task.id)
    const projects = [...new Set([s.project.id, next.fallback.projectId])].sort()
    await tx.$queryRaw(Prisma.sql`SELECT id FROM projects
      WHERE id = ANY(${projects}::uuid[]) ORDER BY id FOR UPDATE`)
    await tx.boardSource.update({ where: { id: s.source.id }, data: { linearBoardConfig: next } })
    const changed = await rehomeLinearTask(tx, { organizationId: s.org.id, sourceId: s.source.id,
      taskId: s.task.id, config: next, externalProjectId: null, providerUserId: s.user.id })
    await reconcileLinearTaskPlacements(tx, { taskId: s.task.id, sourceId: s.source.id,
      config: next, externalProjectId: null, stateId: 'todo' })
    return changed
  })
  return { ...s, all, config, mutate }
}

