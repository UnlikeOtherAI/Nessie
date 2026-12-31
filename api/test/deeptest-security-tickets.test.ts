import assert from 'node:assert/strict'

import type { UoaDeepTestComplianceClient } from '@nessie/runtime'
import Fastify from 'fastify'

import { createRequestHelpers } from '../src/lib/request-helpers.js'
import { registerTaskCommentRoutes } from '../src/routes/task-comments.js'
import { registerTaskRoutes } from '../src/routes/tasks.js'
import type { RouteDeps } from '../src/routes/types.js'
import { inWorld } from './support/deeptest-review-world.js'

inWorld('a security ticket, its comments and its search open to a confirmed member and to nobody else', async (w, prisma) => {
  const projectId = w.project.id
  await prisma.project.update({ where: { id: projectId }, data: { isSecurityProject: true } })
  const ticket = await prisma.task.create({ data: { title: 'Únik tokenu v logu', projectId, boardId: w.board.id,
    organizationId: w.actor.tenant.organizationId } })
  let identity: 'none' | 'unreachable' | 'verified' = 'verified'
  const compliance = {
    getKycStatus: async () => {
      if (identity === 'unreachable') throw new Error('UnlikeOtherAI does not answer')
      return { self: { state: identity }, members: {} }
    },
  } as unknown as UoaDeepTestComplianceClient
  const deps = {
    ...createRequestHelpers(prisma, undefined, compliance), prisma, authSecret: 'synthetic-auth-secret',
    personDisplays: w.deps.personDisplays, requireActorContext: () => w.actor, requireUserActor: () => true,
    realtimeHub: { publishWs: async () => ({}) },
  } as unknown as RouteDeps
  const app = Fastify()
  registerTaskRoutes(app, deps)
  registerTaskCommentRoutes(app, deps)
  const read = async (path: string) => {
    const response = await app.inject({ method: 'GET', url: `/api/v1/tasks/${path}` })
    return { status: response.statusCode, data: response.json().data }
  }
  const named = `search?query=tokenu&boardId=${w.board.id}`
  const closed = async (why: string) => {
    for (const path of [ticket.id, `${ticket.id}/comments`]) assert.equal((await read(path)).status, 404, `${why}: ${path}`)
    assert.deepEqual((await read(named)).data, [], `${why}: search`)
  }

  try {
    await closed('an organisation owner who is not on the project')
    await prisma.projectMember.create({ data: { projectId, userId: w.user.id } })
    const detail = await read(ticket.id)
    assert.deepEqual([detail.status, detail.data.title], [200, 'Únik tokenu v logu'])
    assert.notEqual(detail.data.viewerCanEdit, false, 'a member may change it')
    const said = await app.inject({ method: 'POST', url: `/api/v1/tasks/${ticket.id}/comments`,
      payload: { body: 'Token je zneplatněný.' } })
    assert.equal(said.statusCode, 201, said.body)
    assert.match(JSON.stringify((await read(`${ticket.id}/comments`)).data), /Token je zneplatněný/)
    assert.deepEqual((await read(named)).data.map(({ id }: { id: string }) => id), [ticket.id])
    assert.deepEqual((await read('search?query=tokenu')).data, [], 'a search that names no board stays quiet about it')
    for (const state of ['none', 'unreachable'] as const) {
      identity = state
      await closed(`a member whose identity check says ${state}`)
    }
  } finally {
    await app.close()
  }
})
