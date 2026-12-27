import assert from 'node:assert/strict'
import test from 'node:test'
import { PrismaClient } from '@prisma/client'
import Fastify from 'fastify'
import type { AuthorizedActionContext } from '@nessie/schemas'
import type { FastifyReply } from 'fastify'
import { seedTaskActivity } from '../../packages/team-admin/test/task-activity-db-fixture.js'
import { registerBoardRoutes } from '../src/routes/boards.js'
import { registerTaskRoutes } from '../src/routes/tasks.js'
import { createRouteHarness } from './task-activity-route-harness.js'
import type { RouteDeps } from '../src/routes/types.js'

const dbTest = process.env.DATABASE_URL ? test : test.skip

dbTest('archiving the default board keeps implicit tickets readable but removes edit rights', async t => {
  const prisma = new PrismaClient()
  const h = await createRouteHarness(prisma, [registerBoardRoutes, registerTaskRoutes])
  t.after(async () => { await h.close(); await prisma.$disconnect() })
  const { projectId, defaultBoardId, devBoardId, taskId } = h.ids
  const board = `/api/v1/tasks/projects/${projectId}/boards/${defaultBoardId}`
  const detail = async () => {
    const read = await h.app.inject({ method: 'GET', url: `/api/v1/tasks/${taskId}` })
    assert.equal(read.statusCode, 200, read.body)
    return read.json().data
  }
  const before = await detail()
  assert.equal(before.boardId, null)
  assert.equal(before.viewerCanEdit, true)
  const archive = await h.app.inject({
    method: 'POST', url: `${board}/remove`, payload: { action: 'archive', newDefaultBoardId: devBoardId },
  })
  assert.equal(archive.statusCode, 200, archive.body)
  const frozen = await detail()
  assert.equal(frozen.boardPlacement.boardId, defaultBoardId)
  assert.equal(frozen.viewerCanEdit, false)
  const cards = await h.app.inject({ method: 'GET', url: `${board}/tasks` })
  assert.equal(cards.statusCode, 200, cards.body)
  assert.deepEqual(cards.json().data.tasks.map((task: { id: string; viewerCanEdit: boolean }) =>
    [task.id, task.viewerCanEdit]), [[taskId, false]])
  const move = await h.app.inject({
    method: 'POST', url: `${board}/remove`, payload: { action: 'move', targetBoardId: devBoardId },
  })
  assert.equal(move.statusCode, 200, move.body)
  const moved = await detail()
  assert.equal(moved.boardPlacement.boardId, devBoardId)
  assert.equal(moved.viewerCanEdit, true)
})

dbTest('board removal API requires authority and explicit disposition; archive remains readable', async (t) => {
  const prisma = new PrismaClient()
  const s = await seedTaskActivity(prisma)
  const app = Fastify()
  let canModify = false
  let canRead = true
  let actorId = s.memberId
  let teamId = s.teamId
  registerBoardRoutes(app, {
    prisma,
    // A board removed repaints the project's open boards; nothing listens here.
    realtimeHub: { publishWs: async () => {} },
    requireActorContext: () => ({
      actor: { actorType: 'user', actorId, roles: ['member'] },
      tenant: { organizationId: s.organizationId, teamId },
      actionContext: { requestId: 'board-lifecycle-test' },
    }),
    isProjectAccessibleToActor: async () => canRead,
    requireProjectModifier: async (_actor: AuthorizedActionContext, _id: string, reply: FastifyReply) => {
      if (!canModify) reply.code(403).send({ error: { code: 'FORBIDDEN', message: 'Forbidden' } })
      return canModify
    },
  } as unknown as RouteDeps)
  t.after(async () => { await app.close(); await s.cleanup(); await prisma.$disconnect() })
  const url = `/api/v1/tasks/projects/${s.projectId}/boards/${s.devBoard.id}/remove`
  const post = (payload: unknown) => app.inject({ method: 'POST', url, payload: payload as object })
  assert.equal((await post({ action: 'delete', confirmed: true })).statusCode, 403)
  canModify = true
  assert.equal((await post({})).statusCode, 400)
  assert.equal((await post({ action: 'delete' })).statusCode, 400)
  assert.equal((await post({ action: 'delete', confirmed: false })).statusCode, 400)
  assert.equal((await post({ action: 'move', targetBoardId: s.otherProjectBoard.id })).statusCode, 400)
  assert.equal((await prisma.board.count({ where: { id: s.devBoard.id } })), 1)
  assert.equal((await post({ action: 'archive' })).statusCode, 200)
  const active = await app.inject({ method: 'GET', url: `/api/v1/tasks/projects/${s.projectId}/boards` })
  assert.deepEqual(active.json().data.map((board: { id: string }) => board.id), [s.board.id])
  const archived = await app.inject({ method: 'GET', url: `/api/v1/tasks/projects/${s.projectId}/boards?archived=true` })
  assert.deepEqual(archived.json().data.map((board: { id: string }) => board.id), [s.devBoard.id])
  assert.ok(archived.json().data[0].archivedAt)
  const copy = await app.inject({
    method: 'POST', url: `/api/v1/tasks/projects/${s.projectId}/boards`,
    payload: { name: 'Copy', copyColumnsFromBoardId: s.devBoard.id },
  })
  assert.equal(copy.statusCode, 201, copy.body)
  assert.deepEqual(copy.json().data.columns.map((column: { name: string }) => column.name),
    archived.json().data[0].columns.map((column: { name: string }) => column.name))
  const emptyProject = await prisma.project.create({
    data: { name: 'No boards', organizationId: s.organizationId, teamId, visibility: 'public' },
  })
  const list = (projectId: string) => app.inject({ method: 'GET', url: `/api/v1/tasks/projects/${projectId}/boards` })
  canModify = false
  canRead = false
  actorId = s.outsiderId
  await prisma.project.update({ where: { id: s.projectId }, data: { visibility: 'public' } })
  const publicBoards = await list(s.projectId)
  assert.equal(publicBoards.statusCode, 200, publicBoards.body)
  assert.deepEqual(publicBoards.json().data.map((board: { id: string }) => board.id), [s.board.id, copy.json().data.id])
  const empty = await list(emptyProject.id)
  assert.equal(empty.statusCode, 200, empty.body)
  assert.deepEqual(empty.json().data, [])
  assert.equal(await prisma.board.count({ where: { projectId: emptyProject.id } }), 0)

  teamId = emptyProject.id
  assert.equal((await list(s.projectId)).statusCode, 404)
  teamId = s.teamId
  await prisma.project.update({ where: { id: s.projectId }, data: { visibility: 'protected' } })
  assert.equal((await list(s.projectId)).statusCode, 404)
  assert.equal((await app.inject({
    method: 'GET', url: `/api/v1/tasks/projects/${s.projectId}/boards?archived=true`,
  })).statusCode, 404)
  assert.equal((await post({ action: 'delete', confirmed: true })).statusCode, 404)
  assert.equal((await prisma.board.count({ where: { id: s.devBoard.id } })), 1)
})
