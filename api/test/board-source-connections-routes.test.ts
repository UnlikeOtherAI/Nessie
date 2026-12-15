import assert from 'node:assert/strict'
import test from 'node:test'

import type { PrismaClient } from '@prisma/client'
import Fastify from 'fastify'
import { createLivePersonDisplayResolver } from '@nessie/team-admin'

import { registerBoardSourceConnectionRoutes } from '../src/routes/board-sources/connections.js'
import { registerGlobalAuthHook } from '../src/lib/global-auth-hook.js'
import type { RouteDeps } from '../src/routes/types.js'

const organizationId = '00000000-0000-4000-8000-000000000001'
const userId = '00000000-0000-4000-8000-000000000004'
const connectionId = '00000000-0000-4000-8000-000000000009'
const teamId = '00000000-0000-4000-8000-000000000010'

/**
 * The list route parses what it builds through
 * `BoardSourceConnectionRecordSchema`, so a field added to the contract and not
 * to the mapping is a 500 for every caller — which is exactly what shipped once.
 * These tests exist so the next added field cannot do it again.
 */
const connectionRow = (over: Record<string, unknown> = {}) => ({
  id: connectionId,
  organizationId,
  provider: 'linear',
  status: 'active',
  authMethod: 'api_key',
  externalAccountId: 'linear-user-1',
  externalTenantId: 'linear-org-1',
  ownerUserId: userId,
  selectedTeamId: teamId,
  owner: { displayName: 'Ondrej' },
  lastVerifiedAt: new Date('2026-09-05T00:00:00.000Z'),
  createdAt: new Date('2026-09-01T00:00:00.000Z'),
  ...over,
})

const buildApp = async (rows: ReturnType<typeof connectionRow>[]) => {
  const app = Fastify()
  const prisma = {
    boardSourceConnection: { findMany: async () => rows },
    organization: { findUnique: async () => ({ externalOrgId: null }) },
    user: { findMany: async () => [{ id: userId, uoaSub: null, displayName: 'Ondrej', email: null, avatarUrl: null }] },
  } as unknown as PrismaClient

  registerBoardSourceConnectionRoutes(app, {
    prisma,
    personDisplays: createLivePersonDisplayResolver(),
    config: { auth: { secret: 'test-secret' }, api: { publicUrl: 'http://localhost:5454' } },
    requireActorContext: () => ({
      actor: { actorId: userId, actorType: 'user', roles: ['owner'] },
      tenant: { organizationId, teamId },
      actionContext: { requestId: 'local-connection-list' },
    }),
    requireUserActor: () => true,
  } as unknown as RouteDeps)

  await app.ready()
  return app
}

test('a connection row survives the contract it is parsed against', async () => {
  const app = await buildApp([connectionRow()])
  const response = await app.inject({ method: 'GET', url: '/api/v1/tasks/board-sources/connections' })
  assert.equal(response.statusCode, 200, response.body)
  const [record] = JSON.parse(response.body).data
  assert.equal(record.authMethod, 'api_key')
  assert.equal(record.isOwnedByViewer, true)
  await app.close()
})

test('an OAuth connection reports the method that made it', async () => {
  const app = await buildApp([connectionRow({ authMethod: 'oauth' })])
  const response = await app.inject({ method: 'GET', url: '/api/v1/tasks/board-sources/connections' })
  assert.equal(response.statusCode, 200, response.body)
  assert.equal(JSON.parse(response.body).data[0].authMethod, 'oauth')
  await app.close()
})

test('no route ever echoes a credential back', async () => {
  const app = await buildApp([connectionRow()])
  const response = await app.inject({ method: 'GET', url: '/api/v1/tasks/board-sources/connections' })
  const body = response.body.toLowerCase()
  for (const leak of ['accesstoken', 'ciphertext', 'credential', 'apikey']) {
    assert.equal(body.includes(leak), false, `the list route leaked ${leak}`)
  }
  await app.close()
})

test('OAuth callbacks use state admission while every account-management route keeps bearer admission', async (t) => {
  const app = Fastify()
  t.after(() => app.close())
  const authenticated: string[] = []
  let stateClaims = 0
  let allowed = true
  const prisma = { $queryRaw: async () => { stateClaims += 1; return [] } } as unknown as PrismaClient
  registerGlobalAuthHook(app, {
    prisma, config: { api: { rateLimit: { publicRouteIp: { max: 20, windowMs: 60_000 } } } } as never,
    rateLimiter: { guard: async () => allowed ? { allowed: true } :
      { allowed: false, retryAfterSeconds: 60 } } as never,
    authenticateRequest: async (request, reply) => {
      authenticated.push(request.routeOptions.url)
      reply.code(401).send({ error: { code: 'AUTH_REQUIRED' } })
      return null
    },
  })
  registerBoardSourceConnectionRoutes(app, {
    prisma, config: { api: { publicUrl: 'https://api.nessie.test' } },
    requireActorContext: () => { assert.fail('private handler must not run without bearer admission') },
  } as unknown as RouteDeps)

  for (const provider of ['github', 'linear', 'jira', 'trello']) {
    const callback = await app.inject({ method: 'GET',
      url: `/api/board-sources/connections/${provider}/callback` })
    assert.equal(callback.statusCode, 200, callback.body)
    assert.match(callback.headers['content-type'] ?? '', /text\/html/)
    assert.match(callback.body, /The provider sent no code/)
  }
  assert.equal(stateClaims, 0)
  const invalid = await app.inject({ method: 'GET',
    url: '/api/board-sources/connections/github/callback?code=untrusted&state=unknown' })
  assert.equal(invalid.statusCode, 200)
  assert.match(invalid.body, /sign-in link has already been used/)
  assert.equal(stateClaims, 1)
  assert.deepEqual(authenticated, [])

  const privateRequests = [
    { method: 'GET' as const, url: '/api/v1/tasks/board-sources/providers' },
    { method: 'GET' as const, url: '/api/v1/tasks/board-sources/connections' },
    { method: 'POST' as const, url: '/api/v1/tasks/board-sources/connections/github/start' },
    { method: 'POST' as const, url: '/api/v1/tasks/board-sources/connections/github/api-key' },
    { method: 'POST' as const, url: '/api/v1/tasks/board-sources/connections/trello/confirm' },
    { method: 'POST' as const, url: '/api/v1/tasks/board-sources/connections/trello/complete' },
    { method: 'GET' as const, url: `/api/v1/tasks/board-sources/connections/${connectionId}/containers` },
    { method: 'DELETE' as const, url: `/api/v1/tasks/board-sources/connections/${connectionId}` },
  ]
  for (const request of privateRequests) assert.equal((await app.inject(request)).statusCode, 401)
  assert.equal(authenticated.length, privateRequests.length)
  allowed = false
  assert.equal((await app.inject({ method: 'GET',
    url: '/api/board-sources/connections/github/callback?code=untrusted&state=unknown' })).statusCode, 429)
  assert.equal(stateClaims, 1, 'rate-limited callbacks cannot consume state')
})
