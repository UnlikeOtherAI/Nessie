import assert from 'node:assert/strict'
import test from 'node:test'
import { projectOwningTeamId } from '@nessie/db'

import { reconcileLinearTaskPlacements } from '../src/linear-task-route.js'
import { managedFixture } from './linear-route-lifecycle-fixture.js'

const dbTest = process.env.DATABASE_URL ? test : test.skip

dbTest('source placement uses canonical ordinary team ownership among legacy and hidden teams', async (t) => {
  const s = await managedFixture()
  t.after(s.cleanup)
  await s.prisma.team.update({ where: { id: s.team.id }, data: { projectId: s.project.id } })
  const hidden = await s.prisma.team.create({ data: {
    projectId: s.project.id, name: 'Earlier hidden root', systemManaged: true,
    createdAt: new Date('2000-01-01T00:00:00Z'),
  } })
  await s.prisma.team.create({ data: {
    projectId: s.project.id, name: 'Later ordinary team', createdAt: new Date('2100-01-01T00:00:00Z'),
  } })
  await s.prisma.project.update({ where: { id: s.project.id }, data: { teamId: null } })
  assert.equal(await projectOwningTeamId(s.prisma, s.project.id), s.team.id)
  const aggregateProject = await s.prisma.project.create({ data: {
    organizationId: s.org.id, teamId: s.team.id, name: 'Canonical team aggregate',
  } })
  await s.prisma.projectMember.create({ data: { projectId: aggregateProject.id, userId: s.user.id } })
  await s.prisma.board.update({ where: { id: s.all.id }, data: { projectId: aggregateProject.id } })
  await s.mutate(s.config)
  const placements = await s.prisma.taskBoardPlacement.findMany({
    where: { taskId: s.task.id }, orderBy: { boardId: 'asc' },
  })
  assert.equal(placements.length, 2, 'canonical home and All remain writable with multiple legacy teams')
  assert.equal((await s.prisma.task.findUniqueOrThrow({ where: { id: s.task.id } })).projectId, s.project.id)

  const foreignProject = await s.prisma.project.create({ data: {
    organizationId: s.org.id, teamId: hidden.id, name: 'Another owning team',
  } })
  const foreignBoard = await s.prisma.board.create({ data: {
    organizationId: s.org.id, projectId: foreignProject.id, managedSourceId: s.source.id,
    name: 'Foreign All', position: 0,
  } })
  await s.prisma.boardColumn.create({ data: {
    boardId: foreignBoard.id, organizationId: s.org.id, name: 'Todo', category: 'todo', position: 0,
    stateBindings: [{ sourceId: s.source.id, externalStateId: 'todo' }],
  } })
  const config = { ...s.config, aggregateBoardId: foreignBoard.id }
  await assert.rejects(s.prisma.$transaction(async (tx) => {
    await tx.boardSource.update({ where: { id: s.source.id }, data: { linearBoardConfig: config } })
    await reconcileLinearTaskPlacements(tx, { taskId: s.task.id, sourceId: s.source.id, config,
      externalProjectId: null, stateId: 'todo' })
  }), (error: unknown) => {
    assert.ok(error instanceof Error)
    assert.match(error.message, /Source placement does not match the canonical ticket and configured destination/)
    assert.match(error.message, /23514/, 'foreign ownership is refused by the database constraint')
    return true
  })
  assert.deepEqual(await s.prisma.taskBoardPlacement.findMany({
    where: { taskId: s.task.id }, orderBy: { boardId: 'asc' },
  }), placements, 'a foreign team refusal rolls back every placement change')
})
