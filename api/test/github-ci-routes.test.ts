import assert from 'node:assert/strict'
import test from 'node:test'
import Fastify, { type FastifyReply, type FastifyRequest } from 'fastify'
import type { PrismaClient } from '@prisma/client'
import type { RouteDeps } from '../src/routes/types.js'
import { registerGitHubCiRoutes } from '../src/routes/github-ci.js'

const create = async (signedIn = true) => {
  let reads = 0
  const app = Fastify()
  registerGitHubCiRoutes(app, {
    prisma: { mcpCatalogEntry: { findMany: async () => { reads++; return [] } } } as unknown as PrismaClient,
    secretResolver: { resolve: async () => { throw new Error('No credential should be read') } },
    requireActorContext: (_request: FastifyRequest, reply: FastifyReply) => {
      if (!signedIn) { void reply.code(401).send({ error: 'sign_in_required' }); return null }
      return { tenant: { organizationId: 'org', teamId: 'team' },
        actor: { actorId: 'person', actorType: 'user', roles: ['member'] }, actionContext: {} }
    }, requireUserActor: () => true,
  } as unknown as RouteDeps)
  await app.ready()
  return { app, reads: () => reads }
}

test('the real API entry reports a missing GitHub app without touching a credential or computer', async () => {
  const { app } = await create()
  try {
    const response = await app.inject({ method: 'GET', url: '/api/v1/executors/dev/github-ci/connection' })
    assert.equal(response.statusCode, 200, response.body)
    const connection = response.json().data
    assert.equal(connection.status, 'disconnected')
    assert.equal(connection.preferenceScope, 'org:team:person')
    assert.equal(connection.appPath, '/admin/apps?tier=all&filter=all')
    const report = await app.inject({ method: 'POST', url: '/api/v1/executors/dev/github-ci/pull-requests',
      payload: { repositories: ['owner/repo'] } })
    assert.equal(report.statusCode, 409, report.body)
  } finally { await app.close() }
})

test('invalid repository filters and missing admission are refused before reading apps', async () => {
  for (const signedIn of [true, false]) {
    const { app, reads } = await create(signedIn)
    try {
      const response = await app.inject({ method: 'POST', url: '/api/v1/executors/dev/github-ci/pull-requests',
        payload: { repositories: ['owner/repo status:success'], perRepository: 21 } })
      assert.equal(response.statusCode, signedIn ? 400 : 401, response.body)
      assert.equal(reads(), 0)
    } finally { await app.close() }
  }
})
