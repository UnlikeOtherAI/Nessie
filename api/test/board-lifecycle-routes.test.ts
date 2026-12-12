import assert from 'node:assert/strict'
import test from 'node:test'
import { PrismaClient } from '@prisma/client'
import Fastify from 'fastify'
import type { AuthorizedActionContext } from '@nessie/schemas'
import type { FastifyReply } from 'fastify'
import { seedTaskActivity } from '../../packages/team-admin/test/task-activity-db-fixture.js'
import { registerBoardRoutes } from '../src/sections/tasks/routes/boards.js'
import type { RouteDeps } from '../src/routes/types.js'

const dbTest = process.env.DATABASE_URL ? test : test.skip

dbTest('board removal API requires authority and explicit disposition; archive remains readable', async (t) => {
  const prisma = new PrismaClient()
  const s = await seedTaskActivity(prisma)
  const app = Fastify()
  let canModify = false
  let canRead = true
  await app.register(async (scopedApp) => {
    registerBoardRoutes(scopedApp, {
      prisma,
      requireActorContext: () => ({
        actor: { actorType: 'user', actorId: s.memberId, roles: ['member'] },
        tenant: { organizationId: s.organizationId },
        actionContext: { requestId: 'board-lifecycle-test' },
      }),
      isProjectAccessibleToActor: async () => canRead,
      requireProjectModifier: async (_actor: AuthorizedActionContext, _id: string, reply: FastifyReply) => {
        if (!canModify) reply.code(403).send({ error: { code: 'FORBIDDEN', message: 'Forbidden' } })
        return canModify
      },
    } as unknown as RouteDeps)
  }, { prefix: '/api/v1/tasks' })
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
  canRead = false
  assert.equal((await app.inject({
    method: 'GET', url: `/api/v1/tasks/projects/${s.projectId}/boards?archived=true`,
  })).statusCode, 404)
  assert.equal((await post({ action: 'delete', confirmed: true })).statusCode, 404)
  assert.equal((await prisma.board.count({ where: { id: s.devBoard.id } })), 1)
})
