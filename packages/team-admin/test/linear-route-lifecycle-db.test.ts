import assert from 'node:assert/strict'
import test from 'node:test'
import { Prisma } from '@prisma/client'
import type { LinearBoardConfig } from '@nessie/schemas'
import { seedTicketPublication } from './ticket-publication-db-fixture.js'
import { reconcileLinearBoardColumns } from '../src/linear-board-columns.js'
import { reconcileLinearTaskPlacements, rehomeLinearTask } from '../src/linear-task-route.js'
import { lockTicketColumn, lockTicketForWork, ticketInWorkFlow } from '../src/ticket-work-lock.js'
import { resolveProjectTaskDetailPlacement } from '../src/board-placement.js'

const dbTest = process.env.DATABASE_URL ? test : test.skip
const managedFixture = async () => {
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

dbTest('materializing the same default home preserves work; terminal detail keeps its exact source column', async t => {
  const s = await managedFixture()
  t.after(s.cleanup)
  await s.prisma.task.update({ where: { id: s.task.id }, data: { boardId: null } })
  assert.equal(await s.mutate(s.config), false)
  const materialized = await s.prisma.task.findUniqueOrThrow({ where: { id: s.task.id } })
  assert.equal(materialized.boardId, s.board.id)
  assert.equal(materialized.assigneeAgentId, s.agent.id)
  assert.equal((await s.prisma.agentTicketWork.findUniqueOrThrow({ where: { id: s.work.id } })).status, 'active')
  assert.equal(await s.prisma.taskEvent.count({ where: { taskId: s.task.id, eventType: 'source_route_changed' } }), 0)

  await s.prisma.$transaction(async tx => {
    await lockTicketForWork(tx, s.task.id)
    await tx.task.update({ where: { id: s.task.id }, data: { status: 'cancelled', archivedAt: null } })
    await tx.taskExternalLink.update({ where: { taskId: s.task.id }, data: { remoteStateId: 'canceled' } })
    await reconcileLinearTaskPlacements(tx, { taskId: s.task.id, sourceId: s.source.id,
      config: s.config, externalProjectId: null, stateId: 'canceled' })
  })
  const canceled = await s.prisma.task.findUniqueOrThrow({ where: { id: s.task.id } })
  const column = await s.prisma.boardColumn.findFirstOrThrow({ where: { boardId: s.board.id,
    stateBindings: { array_contains: [{ sourceId: s.source.id, externalStateId: 'canceled' }] } } })
  assert.equal((await resolveProjectTaskDetailPlacement(s.prisma, canceled))?.columnId, column.id)
  assert.equal(await s.prisma.$transaction(tx => lockTicketColumn(tx, s.task.id)), null,
    'an exact terminal display column cannot restore work authority')
  assert.equal(await ticketInWorkFlow(s.prisma, { taskId: s.task.id, boardId: s.board.id,
    config: { boardId: s.board.id, onAssignment: true } }), false)
})

for (const change of ['excluded', 'inactive', 'new-home'] as const) {
  dbTest(`a ${change} route preserves identity/history and ends the old local worker`, async t => {
    const s = await managedFixture()
    t.after(s.cleanup)
    await s.mutate(s.config)
    const originalLink = await s.prisma.taskExternalLink.findUniqueOrThrow({ where: { taskId: s.task.id } })
    const next: LinearBoardConfig = structuredClone(s.config)
    const retained = await s.prisma.board.create({ data: { organizationId: s.org.id,
      projectId: s.project.id, name: 'Retained route', position: 2, managedSourceId: s.source.id } })
    if (change === 'excluded') {
      next.projectIds = ['other']
      next.projectRoutes = [{ ...next.fallback, boardId: retained.id,
        externalProjectId: 'other', externalProjectName: 'Other', archived: false }]
    } else if (change === 'inactive') {
      next.projectRoutes = [{ ...next.fallback, externalProjectId: 'inactive',
        externalProjectName: 'Inactive', archived: true }]
      await s.prisma.taskExternalLink.update({ where: { taskId: s.task.id }, data: { remoteProjectId: 'inactive' } })
      // Exercise the explicit inactive route without changing its canonical home.
      next.fallback = { ...next.fallback, boardId: retained.id }
    } else {
      const project = await s.prisma.project.create({ data: { organizationId: s.org.id,
        teamId: s.team.id, name: 'New owning project' } })
      const board = await s.prisma.board.create({ data: { organizationId: s.org.id, projectId: project.id,
        name: 'New home', position: 0, managedSourceId: s.source.id } })
      next.fallback = { projectId: project.id, boardId: board.id }
      await s.prisma.$transaction(tx => reconcileLinearBoardColumns(tx, { ...s.source, stateMapping: [] }, next,
        { states: [{ id: 'todo', name: 'Todo', suggestedCategory: 'todo' }], fields: [], members: [] }))
    }
    const migrate = change === 'inactive' ? s.prisma.$transaction(async tx => {
      await lockTicketForWork(tx, s.task.id)
      await tx.$queryRaw`SELECT id FROM projects WHERE id = ${s.project.id}::uuid FOR UPDATE`
      await tx.boardSource.update({ where: { id: s.source.id }, data: { linearBoardConfig: next } })
      return rehomeLinearTask(tx, { organizationId: s.org.id, sourceId: s.source.id,
        taskId: s.task.id, config: next, externalProjectId: 'inactive', providerUserId: s.user.id })
    }) : s.mutate(next)
    assert.equal(await migrate, change === 'new-home')
    const task = await s.prisma.task.findUniqueOrThrow({ where: { id: s.task.id } })
    assert.equal(task.assigneeAgentId, null)
    assert.equal(task.assigneeUserId, s.user.id, 'restore the real provider-human projection')
    assert.equal(task.projectId, change === 'new-home' ? next.fallback.projectId : s.project.id)
    assert.equal((await s.prisma.agentTicketWork.findUniqueOrThrow({ where: { id: s.work.id } })).status, 'cancelled')
    const link = await s.prisma.taskExternalLink.findUniqueOrThrow({ where: { taskId: s.task.id } })
    assert.equal(link.sourceId, s.source.id)
    assert.equal(link.externalId, originalLink.externalId)
    assert.equal(link.localAgentAssignment, false)
    assert.ok(await s.prisma.taskEvent.count({ where: { taskId: s.task.id } }), 'old work retains its audit')
  })
}
