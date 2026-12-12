import assert from 'node:assert/strict'
import test from 'node:test'

import { PrismaClient } from '@prisma/client'

import { registerBoardRoutes } from '../src/routes/boards.js'
import { registerTaskRoutes } from '../src/routes/tasks.js'
import { createRouteHarness } from './task-activity-route-harness.js'

const runDatabaseTest = process.env.DATABASE_URL ? test : test.skip

/**
 * Every write a board screen shows reaches the other screens of the team:
 * a new ticket and a move as `task.updated`, a board made, renamed or removed
 * and a cleared Done column as `board.updated` (ids only). A family's lists and
 * a work board stay current through the same frames.
 */
runDatabaseTest('board and ticket writes publish what other open boards refresh on', async (t) => {
  const prisma = new PrismaClient()
  const h = await createRouteHarness(prisma, [registerBoardRoutes, registerTaskRoutes])
  t.after(async () => {
    await h.close()
    await prisma.$disconnect()
  })
  const boards = `/api/v1/tasks/projects/${h.ids.projectId}/boards`
  const boardUpdated = { event: 'board.updated', data: { projectId: h.ids.projectId } }

  const made = await h.app.inject({ method: 'POST', url: boards, payload: { name: 'Gifts' } })
  assert.equal(made.statusCode, 201, made.body)
  type Made = { id: string; createdAt?: string; columns: { id: string; category: string }[] }
  const board = JSON.parse(made.body).data as Made
  assert.ok(board.createdAt && !Number.isNaN(Date.parse(board.createdAt)), 'a board says when it was made')
  assert.deepEqual(h.published, [boardUpdated], 'a new board repaints')

  const listed = JSON.parse((await h.app.inject({ method: 'GET', url: boards })).body).data as { id: string; createdAt?: string }[]
  assert.ok(listed.every((entry) => typeof entry.createdAt === 'string'), 'the boards read carries each board\'s age')

  h.published.length = 0
  const renamed = await h.app.inject({ method: 'PATCH', url: `${boards}/${board.id}`, payload: { name: 'Presents' } })
  assert.equal(renamed.statusCode, 200, renamed.body)
  assert.deepEqual(h.published, [boardUpdated], 'a rename repaints')

  h.published.length = 0
  const created = await h.app.inject({
    method: 'POST', url: '/api/v1/tasks', payload: { title: 'Socks', projectId: h.ids.projectId, boardId: board.id },
  })
  assert.equal(created.statusCode, 201, created.body)
  const ticket = JSON.parse(created.body).data as { id: string; status: string }
  assert.deepEqual(h.published, [{ event: 'task.updated', data: { taskId: ticket.id, status: ticket.status } }],
    'a new ticket reaches every open board, as a move does')

  const done = board.columns.find((column) => column.category === 'done')!
  const moved = await h.app.inject({ method: 'POST', url: `/api/v1/tasks/${ticket.id}/move`, payload: { columnId: done.id } })
  assert.equal(moved.statusCode, 200, moved.body)

  h.published.length = 0
  const empty = await h.app.inject({
    method: 'POST', url: '/api/v1/tasks/archive-done', payload: { projectId: h.ids.projectId, boardId: h.ids.devBoardId },
  })
  assert.equal(JSON.parse(empty.body).data.count, 0)
  assert.deepEqual(h.published, [], 'clearing nothing tells nobody')

  const cleared = await h.app.inject({
    method: 'POST', url: '/api/v1/tasks/archive-done', payload: { projectId: h.ids.projectId, boardId: board.id, olderThanDays: null },
  })
  assert.equal(JSON.parse(cleared.body).data.count, 1, cleared.body)
  assert.deepEqual(h.published, [boardUpdated], 'a cleared Done column repaints once')

  h.published.length = 0
  const removed = await h.app.inject({
    method: 'POST', url: `${boards}/${board.id}/remove`, payload: { action: 'delete', confirmed: true },
  })
  assert.equal(removed.statusCode, 200, removed.body)
  assert.deepEqual(h.published, [boardUpdated], 'a removed board repaints')

  // A refused write publishes nothing.
  h.published.length = 0
  h.as(h.ids.outsiderId)
  assert.equal((await h.app.inject({ method: 'POST', url: boards, payload: { name: 'Nope' } })).statusCode, 404)
  assert.deepEqual(h.published, [])
})
