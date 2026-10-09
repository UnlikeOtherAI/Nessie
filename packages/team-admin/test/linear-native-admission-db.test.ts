import assert from 'node:assert/strict'
import test from 'node:test'
import type { PrismaClient } from '@prisma/client'
import type { AuthorizedActionContext } from '@nessie/schemas'
import { managedFixture } from './linear-route-lifecycle-fixture.js'
import { createProjectTask } from '../src/project-tasks.js'
import { moveProjectTaskToColumn } from '../src/project-task-move.js'
import { updateBoard } from '../src/board-structure.js'
import { removeBoard } from '../src/board-lifecycle.js'
import { setProjectTaskIteration } from '../src/project-task-iteration.js'

const dbTest = process.env.DATABASE_URL ? test : test.skip

dbTest('native create refuses explicit and implicit managed homes; regular creation and sprint membership remain visible', async t => {
  const s = await managedFixture()
  t.after(s.cleanup)
  const input = { organizationId: s.org.id, projectId: s.project.id, createdByUserId: s.user.id,
    title: 'Native ticket', actorContext: { actor: { actorType: 'user', actorId: s.user.id },
      tenant: { organizationId: s.org.id, teamId: s.team.id } } as AuthorizedActionContext }
  assert.deepEqual(await createProjectTask(s.prisma, { ...input, boardId: s.board.id }), { error: 'BOARD_MANAGED' })
  assert.deepEqual(await createProjectTask(s.prisma, input), { error: 'BOARD_MANAGED' })
  await s.prisma.board.update({ where: { id: s.board.id }, data: { isDefault: false } })
  const native = await s.prisma.board.create({ data: { organizationId: s.org.id, projectId: s.project.id,
    name: 'Native', isDefault: true, position: 2 } })
  assert.deepEqual(await updateBoard(s.prisma, s.project.id, s.board.id, { isDefault: true }),
    { error: 'BOARD_TARGET_INVALID' })
  assert.deepEqual(await removeBoard(s.prisma, s.project.id, native.id, {
    action: 'move', targetBoardId: s.board.id }), { error: 'BOARD_TARGET_INVALID' })
  assert.deepEqual(await removeBoard(s.prisma, s.project.id, native.id, {
    action: 'archive', newDefaultBoardId: s.board.id }), { error: 'BOARD_TARGET_INVALID' })
  const created = await createProjectTask(s.prisma, input)
  assert.ok(!('error' in created))
  assert.equal(created.boardId, null)
  const column = await s.prisma.boardColumn.findFirstOrThrow({ where: { boardId: s.board.id } })
  assert.deepEqual(await moveProjectTaskToColumn(s.prisma, { organizationId: s.org.id, taskId: created.id,
    actorId: s.user.id, columnId: column.id }), { error: 'COLUMN_NOT_FOUND' })
  assert.equal(await s.prisma.taskBoardPlacement.count({ where: { taskId: created.id } }), 0)
  const sprint = await s.prisma.iteration.create({ data: { organizationId: s.org.id,
    projectId: s.project.id, name: 'Sprint', position: 0 } })
  const planned = await setProjectTaskIteration(s.prisma, { organizationId: s.org.id,
    taskId: created.id, iterationId: sprint.id })
  assert.ok(!('error' in planned))
  assert.equal(planned.boardId, null)
  assert.equal(planned.iterationId, sprint.id)
  assert.equal((await s.prisma.board.findUniqueOrThrow({ where: { id: native.id } })).managedSourceId, null)

  const nativeColumn = await s.prisma.boardColumn.create({ data: { organizationId: s.org.id,
    boardId: native.id, name: 'Inbox', category: 'todo', position: 0 } })
  let movedDuringDiscovery = false
  const moving = s.prisma.$extends({ query: { board: { async findMany({ args, query }) {
    const rows = await query(args)
    if (!movedDuringDiscovery) {
      movedDuringDiscovery = true
      await s.prisma.board.update({ where: { id: native.id }, data: { managedSourceId: s.source.id } })
    }
    return rows
  } } } }) as unknown as PrismaClient
  assert.deepEqual(await moveProjectTaskToColumn(moving, { organizationId: s.org.id, taskId: created.id,
    actorId: s.user.id, columnId: nativeColumn.id }), { error: 'COLUMN_NOT_FOUND' })
  assert.equal(movedDuringDiscovery, true)
  assert.equal(await s.prisma.taskBoardPlacement.count({ where: { taskId: created.id } }), 0)
  await s.prisma.board.update({ where: { id: native.id }, data: { managedSourceId: null } })

  let changed = false
  const racing = s.prisma.$extends({ query: { board: { async findUnique({ args, query }) {
    const row = await query(args)
    if (!changed && args.where.id === native.id) {
      changed = true
      await s.prisma.board.update({ where: { id: native.id }, data: { managedSourceId: s.source.id } })
    }
    return row
  } } } }) as unknown as PrismaClient
  assert.deepEqual(await createProjectTask(racing, { ...input, title: 'Raced admission' }), { error: 'BOARD_MANAGED' })
  assert.equal(changed, true)
  assert.equal(await s.prisma.task.count({ where: { title: 'Raced admission', organizationId: s.org.id } }), 0)
})
