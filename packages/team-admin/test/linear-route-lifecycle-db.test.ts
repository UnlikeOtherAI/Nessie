import assert from 'node:assert/strict'
import test from 'node:test'
import type { PrismaClient } from '@prisma/client'
import type { ContainerDescription } from '@nessie/board-sources'
import type { LinearBoardConfig } from '@nessie/schemas'
import { managedFixture } from './linear-route-lifecycle-fixture.js'
import { reconcileLinearBoardColumns } from '../src/linear-board-columns.js'
import { reconcileLinearTaskPlacements, rehomeLinearTask } from '../src/linear-task-route.js'
import { lockTicketColumn, lockTicketForWork, ticketInWorkFlow } from '../src/ticket-work-lock.js'
import { readTaskBoardLocations, resolveProjectTaskDetailPlacement } from '../src/board-placement.js'
import { refreshLinearSourceSchema } from '../src/linear-source-schema.js'
import { LinearSourceContentionError } from '../src/linear-source-retry.js'
import { putBoardSourceMappings } from '../src/board-source-structure.js'
import { parseStateMapping } from '../src/board-source-apply.js'

const dbTest = process.env.DATABASE_URL ? test : test.skip

dbTest('polling refreshes exact states idempotently without rewinding history or overwriting a route decision', async t => {
  const s = await managedFixture()
  t.after(s.cleanup)
  await s.mutate(s.config)
  const checkpoint = { phase: 'incremental', watermark: '2026-10-08T00:00:00Z', openIssuesBackfilled: true }
  await s.prisma.boardSource.update({ where: { id: s.source.id }, data: { checkpoint } })
  const before = await s.prisma.boardColumn.findMany({ where: { boardId: s.board.id } })
  const description: ContainerDescription = { states: [
    { id: 'new', name: 'Ready', suggestedCategory: 'todo' },
    { id: 'todo', name: 'Ready', suggestedCategory: 'todo' },
  ], projects: [], fields: [], members: [] }
  for (let attempt = 0; attempt < 2; attempt += 1) {
    assert.equal(await refreshLinearSourceSchema(s.prisma, s.source.id, description), true)
  }
  const after = await s.prisma.boardColumn.findMany({ where: { boardId: s.board.id }, orderBy: { position: 'asc' } })
  assert.equal(after.length, 3)
  assert.equal(after[1]!.id, before.find(column => column.name === 'Todo')!.id)
  assert.deepEqual(after.map(column => [column.name, column.sourceStateRetired]),
    [['Ready', false], ['Ready', false], ['Canceled', true]])
  const refreshed = await s.prisma.boardSource.findUniqueOrThrow({ where: { id: s.source.id } })
  assert.deepEqual(refreshed.checkpoint, checkpoint)
  assert.equal((await s.prisma.agentTicketWork.findUniqueOrThrow({ where: { id: s.work.id } })).status, 'active')

  const ownerBoard = await s.prisma.board.create({ data: { organizationId: s.org.id,
    projectId: s.project.id, name: 'New selected project', position: 2, managedSourceId: s.source.id } })
  let changed = false
  const racing = s.prisma.$extends({ query: { boardSource: { async findUnique({ args, query }) {
    const row = await query(args)
    if (!changed) {
      changed = true
      await s.prisma.boardSource.update({ where: { id: s.source.id }, data: {
        linearBoardConfig: { ...s.config, projectIds: ['new-project'], projectRoutes: [{
          ...s.config.fallback, boardId: ownerBoard.id, externalProjectId: 'new-project',
          externalProjectName: 'Explicit owner decision', archived: false }] } } })
    }
    return row
  } } } }) as unknown as PrismaClient
  await assert.rejects(refreshLinearSourceSchema(racing, s.source.id, description), LinearSourceContentionError)
  assert.equal(changed, true)
  assert.deepEqual((await s.prisma.boardColumn.findMany({ where: { boardId: s.board.id },
    orderBy: { position: 'asc' } })).map(column => column.id), after.map(column => column.id))
})

dbTest('unchanged polling does no task reads, locks or writes at scale and still refuses revoked owner standing', async t => {
  const s = await managedFixture()
  t.after(s.cleanup)
  const description: ContainerDescription = { states: [
    { id: 'todo', name: 'Todo', suggestedCategory: 'todo' },
    { id: 'canceled', name: 'Canceled', suggestedCategory: 'archived' },
  ], projects: [], fields: [], members: [] }
  await s.prisma.task.createMany({ data: Array.from({ length: 200 }, (_, index) => ({
    organizationId: s.org.id, projectId: s.project.id, boardId: s.board.id, title: `Mirror ${index}`,
  })) })
  const rows = await s.prisma.task.findMany({ where: { projectId: s.project.id, id: { not: s.task.id } },
    select: { id: true } })
  await s.prisma.taskExternalLink.createMany({ data: rows.map(row => ({ organizationId: s.org.id,
    sourceId: s.source.id, taskId: row.id, externalId: row.id, externalKey: row.id,
    externalUrl: 'https://linear.app/test', remoteProjectKnown: true, remoteProjectId: null, remoteStateId: 'todo' })) })
  let taskQueries = 0
  let writes = 0
  const monitored = s.prisma.$extends({ query: { $allModels: { async $allOperations({ model, operation, args, query }) {
    if (model === 'Task' || model === 'TaskExternalLink' || model === 'TaskBoardPlacement') taskQueries += 1
    if (['create', 'createMany', 'update', 'updateMany', 'delete', 'deleteMany', 'upsert'].includes(operation)) writes += 1
    return query(args)
  } }, async $queryRaw({ args, query }) {
    assert.doesNotMatch(JSON.stringify(args), /FROM tasks|FROM projects/i, 'no ticket/project row lock on unchanged polls')
    return query(args)
  } } }) as unknown as PrismaClient
  for (let index = 0; index < 3; index += 1) assert.equal(
    await refreshLinearSourceSchema(monitored, s.source.id, description), true)
  assert.equal(taskQueries, 0)
  assert.equal(writes, 0)
  await s.prisma.projectMember.deleteMany({ where: { projectId: s.project.id, userId: s.user.id } })
  await assert.rejects(refreshLinearSourceSchema(monitored, s.source.id, description), /OWNER_ACCESS_REVOKED/)
  assert.equal(writes, 0)
})

dbTest('legacy mapping writes cannot collapse or overwrite provider-managed states, including after a refresh race', async t => {
  const s = await managedFixture()
  t.after(s.cleanup)
  const source = await s.prisma.boardSource.findUniqueOrThrow({ where: { id: s.source.id } })
  const input = { stateMapping: parseStateMapping(source.stateMapping), fieldMappings: [], identityLinks: [],
    actorUserId: s.user.id, viewer: { organizationId: s.org.id, teamId: s.team.id,
      userId: s.user.id, isOrganizationAdmin: true } }
  assert.deepEqual(await putBoardSourceMappings(s.prisma, s.project.id, s.source.id, {
    ...input, stateMapping: input.stateMapping.slice(0, 1) }), { error: 'SOURCE_MANAGED_COLUMN_REQUIRED' })
  let changed = false
  const racing = s.prisma.$extends({ query: { boardSourceIdentityLink: { async findMany({ args, query }) {
    const rows = await query(args)
    if (!changed) {
      changed = true
      await s.prisma.boardSource.update({ where: { id: s.source.id }, data: {
        stateMapping: [...input.stateMapping, { externalStateId: 'new', externalStateName: 'New release',
          category: 'done', isDefaultForCategory: false }] } })
    }
    return rows
  } } } }) as unknown as PrismaClient
  assert.deepEqual(await putBoardSourceMappings(racing, s.project.id, s.source.id, input),
    { error: 'SOURCE_MANAGED_COLUMN_REQUIRED' })
  assert.equal(changed, true)
  assert.equal(parseStateMapping((await s.prisma.boardSource.findUniqueOrThrow({
    where: { id: s.source.id } })).stateMapping).length, input.stateMapping.length + 1)
})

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
  assert.equal((await readTaskBoardLocations(s.prisma, [canceled])).get(canceled.id)?.column, column.name)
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
