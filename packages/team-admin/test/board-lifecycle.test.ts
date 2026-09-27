import assert from 'node:assert/strict'
import test from 'node:test'
import { randomUUID } from 'node:crypto'
import { PrismaClient } from '@prisma/client'
import type { NormalisedItem } from '@nessie/board-sources'
import { RemoveBoardBodySchema } from '@nessie/schemas'
import { removeBoard } from '../src/board-lifecycle.js'
import { applyInboundItem, type BoardSourceApplyContext } from '../src/board-source-apply.js'
import { listBoards, updateBoard } from '../src/board-structure.js'
import { seedTaskActivity, type TaskActivitySeed } from './task-activity-db-fixture.js'

const dbTest = process.env.DATABASE_URL ? test : test.skip
const context = (seed: TaskActivitySeed): BoardSourceApplyContext => ({
  id: seed.sourceId, organizationId: seed.organizationId, projectId: seed.projectId,
  provider: 'linear', fieldMappings: [], identityByExternalUserId: new Map(),
  stateMapping: [{ externalStateId: 'todo', externalStateName: 'To do', category: 'todo', isDefaultForCategory: true }],
})
const item: NormalisedItem = {
  externalId: 'late-arrival', externalKey: 'ENG-2', url: 'https://linear.app/test/ENG-2',
  title: 'Late provider event', description: '', stateId: 'todo', stateName: 'To do',
  assignee: null, priority: 'medium', dueDate: null, labels: [], fields: {},
  createdAt: '2026-09-01T00:00:00.000Z', updatedAt: '2026-09-02T00:00:00.000Z', archived: false,
}

test('ticket deletion requires an explicit destructive confirmation', () => {
  assert.equal(RemoveBoardBodySchema.safeParse({}).success, false)
  assert.equal(RemoveBoardBodySchema.safeParse({ action: 'delete' }).success, false)
  assert.equal(RemoveBoardBodySchema.safeParse({ action: 'delete', confirmed: false }).success, false)
  assert.equal(RemoveBoardBodySchema.safeParse({ action: 'delete', confirmed: true }).success, true)
  assert.equal(RemoveBoardBodySchema.safeParse({ action: 'move' }).success, false)
})

dbTest('delete removes the entire owned pool, disconnects sources, and refuses stale imports', async (t) => {
  const prisma = new PrismaClient()
  const s = await seedTaskActivity(prisma)
  t.after(async () => { await s.cleanup(); await prisma.$disconnect() })
  const preserved = await prisma.task.create({
    data: { projectId: s.projectId, organizationId: s.organizationId, boardId: s.devBoard.id, title: 'Keep me' },
  })
  await prisma.task.update({ where: { id: s.nativeTaskId }, data: { archivedAt: new Date() } })
  await prisma.board.update({ where: { id: s.board.id }, data: { filter: { sources: 'native' } } })
  assert.deepEqual(await removeBoard(prisma, s.projectId, s.board.id, {
    action: 'delete', confirmed: true, newDefaultBoardId: s.devBoard.id,
  }, s.memberId), { ok: true })
  assert.equal(await prisma.task.count({ where: { id: { in: [s.nativeTaskId, s.mirroredTaskId] } } }), 0)
  assert.equal(await prisma.task.count({ where: { id: preserved.id } }), 1)
  assert.equal(await prisma.boardSource.count({ where: { id: s.sourceId } }), 0)
  assert.deepEqual(await applyInboundItem(prisma, context(s), item), { applied: 'paused' })
  assert.equal(await prisma.task.count({ where: { projectId: s.projectId } }), 1)
  assert.equal(await prisma.auditLog.count({ where: { resourceId: s.board.id, action: 'board.delete' } }), 1)
})

dbTest('archive pins default tickets, freezes writes and imports, and remains reachable in the archive', async (t) => {
  const prisma = new PrismaClient()
  const s = await seedTaskActivity(prisma, { writeMode: 'read_write' })
  t.after(async () => { await s.cleanup(); await prisma.$disconnect() })
  const comment = await prisma.taskComment.create({
    data: { taskId: s.nativeTaskId, organizationId: s.organizationId, authorUserId: s.memberId, body: 'Keep this' },
  })
  const checklist = await prisma.taskChecklist.create({
    data: {
      taskId: s.nativeTaskId, organizationId: s.organizationId, sourceTemplateId: randomUUID(),
      sourceTemplateVersion: 1, title: 'Frozen checklist',
      steps: { create: { sequence: 0, key: 'review', title: 'Review', instructions: 'Review the ticket' } },
    }, include: { steps: true },
  })
  assert.deepEqual(await removeBoard(prisma, s.projectId, s.board.id, {
    action: 'archive', newDefaultBoardId: s.devBoard.id,
  }, s.memberId), { ok: true })
  const project = { id: s.projectId, organizationId: s.organizationId }
  assert.deepEqual((await listBoards(prisma, project)).map((board) => board.id), [s.devBoard.id])
  assert.deepEqual((await listBoards(prisma, project, true)).map((board) => board.id), [s.board.id])
  assert.equal(await prisma.task.count({ where: { boardId: s.board.id } }), 2)
  assert.deepEqual(await applyInboundItem(prisma, context(s), item), { applied: 'paused' })
  await assert.rejects(prisma.task.update({ where: { id: s.nativeTaskId }, data: { title: 'Changed' } }), /BOARD_ARCHIVED/)
  await assert.rejects(prisma.taskComment.update({ where: { id: comment.id }, data: { body: 'Changed' } }), /BOARD_ARCHIVED/)
  await assert.rejects(prisma.taskChecklistStep.update({
    where: { id: checklist.steps[0]!.id }, data: { completedAt: new Date() },
  }), /BOARD_ARCHIVED/)
  await assert.rejects(prisma.boardColumn.update({
    where: { id: s.boardColumnId }, data: { name: 'Changed' },
  }), /BOARD_ARCHIVED/)
  // A stale sync completing or someone pressing Resume cannot revive an archive.
  const source = await prisma.boardSource.update({
    where: { id: s.sourceId }, data: { healthState: 'active', nextRunAt: new Date(), writeMode: 'read_write' },
  })
  assert.equal(source.healthState, 'paused')
  assert.equal(source.nextRunAt, null)
  assert.equal(source.writeMode, 'read_only')
  assert.ok('error' in await updateBoard(prisma, s.projectId, s.board.id, { isDefault: true }))
  assert.deepEqual(await removeBoard(prisma, s.projectId, s.board.id, {
    action: 'delete', confirmed: true,
  }, s.memberId), { ok: true })
  assert.equal(await prisma.task.count({ where: { projectId: s.projectId } }), 0)
})

dbTest('move preserves status and source ownership, including future imports after default changes', async (t) => {
  const prisma = new PrismaClient()
  const s = await seedTaskActivity(prisma)
  t.after(async () => { await s.cleanup(); await prisma.$disconnect() })
  await prisma.task.update({ where: { id: s.nativeTaskId }, data: { status: 'done' } })
  assert.deepEqual(await removeBoard(prisma, s.projectId, s.board.id, {
    action: 'move', targetBoardId: s.devBoard.id,
  }, s.memberId), { ok: true })
  const native = await prisma.task.findUniqueOrThrow({ where: { id: s.nativeTaskId } })
  assert.equal(native.boardId, s.devBoard.id)
  assert.equal(native.status, 'done')
  assert.equal((await prisma.boardSource.findUniqueOrThrow({ where: { id: s.sourceId } })).boardId, s.devBoard.id)
  const extra = await prisma.board.create({
    data: { projectId: s.projectId, organizationId: s.organizationId, name: 'New default', position: 2 },
  })
  await updateBoard(prisma, s.projectId, extra.id, { isDefault: true })
  const applied = await applyInboundItem(prisma, context(s), item)
  assert.equal(applied.applied, 'created')
  if (applied.applied !== 'created') return
  assert.equal((await prisma.task.findUniqueOrThrow({ where: { id: applied.taskId } })).boardId, s.devBoard.id)
})

dbTest('invalid, foreign, self and last-board destinations do not change data', async (t) => {
  const prisma = new PrismaClient()
  const s = await seedTaskActivity(prisma)
  t.after(async () => { await s.cleanup(); await prisma.$disconnect() })
  for (const targetBoardId of [s.board.id, s.otherProjectBoard.id]) {
    assert.deepEqual(await removeBoard(prisma, s.projectId, s.board.id, {
      action: 'move', targetBoardId,
    }), { error: 'BOARD_TARGET_INVALID' })
  }
  assert.deepEqual(await removeBoard(prisma, s.projectId, s.board.id, { action: 'archive' }),
    { error: 'BOARD_DEFAULT_REPLACEMENT_REQUIRED' })
  await removeBoard(prisma, s.projectId, s.devBoard.id, { action: 'archive' })
  assert.deepEqual(await removeBoard(prisma, s.projectId, s.board.id, {
    action: 'delete', confirmed: true,
  }), { error: 'BOARD_LAST' })
  assert.equal(await prisma.task.count({ where: { projectId: s.projectId } }), 2)
})
