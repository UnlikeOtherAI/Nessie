import assert from 'node:assert/strict'
import test from 'node:test'
import Fastify from 'fastify'
import { registerT3EnvironmentDirectoryRoutes } from '../src/routes/t3-environment-directory.js'
import { registerT3EnvironmentAuthRoutes } from '../src/routes/t3-environment-auth.js'
import type { RouteDeps } from '../src/routes/types.js'
import { leaseTestPrisma } from '../../packages/executor-manage/test/lease-fixture.js'
import { seedT3EnvironmentWorld } from '../../packages/executor-manage/test/t3-environment-fixture.js'

if (!process.env.DATABASE_URL) throw Error('T3_ENVIRONMENT_REQUIRES_MIGRATED_ISOLATED_DATABASE')

test('registered routes expose offline discovery and fail closed without current source consent', async () => {
  const prisma = leaseTestPrisma()
  const world = await seedT3EnvironmentWorld(prisma)
  let actor = await world.actorFor(world.holderId)
  const app = Fastify()
  const deps = { prisma, humanAuthority: world.admission,
    config: { mode: 'hosted', api: { publicUrl: 'https://api.nessie.test' } },
    requireActorContext: (_request: unknown, reply: { code: (code: number) => { send: () => void } }) => {
      if (!actor) reply.code(401).send()
      return actor
    },
  } as unknown as RouteDeps
  registerT3EnvironmentDirectoryRoutes(app, deps)
  registerT3EnvironmentAuthRoutes(app, deps)
  try {
    const list = await app.inject({ method: 'GET', url: '/api/t3/environments', headers: {
      host: 'attacker.test', 'x-forwarded-host': 'attacker.test', 'x-forwarded-proto': 'http',
    } })
    assert.equal(list.statusCode, 200)
    assert.equal(list.headers['cache-control'], 'no-store')
    const environments = list.json().environments
    assert.equal(environments[0].environmentId, world.environmentId)
    assert.equal(environments[0].endpoint.httpBaseUrl,
      `https://api.nessie.test/t3/environments/${world.routeKey}/`)
    assert.equal(environments[0].connectable, false)
    assert.equal('data' in list.json(), false)
    const url = `/api/t3/environments/${world.routeKey}/connect`
    const mismatch = await app.inject({ method: 'POST', url, payload: { expectedEnvironmentId: 'different' } })
    assert.equal(mismatch.statusCode, 400)
    assert.equal(mismatch.json().error.code, 'T3_ENVIRONMENT_SOURCE_MISMATCH')
    const unavailable = await app.inject({ method: 'POST', url,
      payload: { expectedEnvironmentId: world.environmentId } })
    assert.equal(unavailable.statusCode, 503)
    assert.equal(unavailable.json().error.code, 'T3_ENVIRONMENT_SOURCE_GRANT_UNBOUND')
    assert.equal('credential' in unavailable.json(), false)
    const mount = `/t3/environments/${world.routeKey}`
    const session = await app.inject(`${mount}/api/auth/session`)
    assert.equal(session.statusCode, 200)
    assert.equal(session.json().authenticated, false)
    assert.deepEqual(session.json().auth.sessionMethods, ['bearer-access-token', 'dpop-access-token'])
    const malformed = await app.inject({ method: 'POST', url: `${mount}/oauth/token`, payload: {} })
    assert.equal(malformed.statusCode, 400)
    assert.equal(malformed.json()._tag, 'EnvironmentRequestInvalidError')
    const token = await app.inject({ method: 'POST', url: `${mount}/oauth/token`,
      headers: { 'content-type': 'application/x-www-form-urlencoded' },
      payload: new URLSearchParams({ grant_type: 'urn:ietf:params:oauth:grant-type:token-exchange',
        subject_token_type: 'urn:t3:params:oauth:token-type:environment-bootstrap',
        subject_token: 'unknown', requested_token_type: 'urn:ietf:params:oauth:token-type:access_token' }).toString() })
    assert.equal(token.statusCode, 401)
    assert.equal(token.json()._tag, 'EnvironmentAuthInvalidError')
    assert.equal(token.headers['cache-control'], 'no-store')
    assert.equal((await app.inject({ method: 'POST', url: `${mount}/api/auth/websocket-ticket` })).statusCode, 401)
    const widened = await app.inject({ method: 'POST', url,
      payload: { expectedEnvironmentId: world.environmentId, grants: ['command'] } })
    assert.equal(widened.statusCode, 400)
    actor = await world.actorFor(world.memberId)
    assert.deepEqual((await app.inject('/api/t3/environments')).json(), { environments: [] })
    const shared = await app.inject({ method: 'POST', url, payload: { expectedEnvironmentId: world.environmentId } })
    assert.equal(shared.statusCode, 404)
    actor = undefined
    assert.equal((await app.inject('/api/t3/environments')).statusCode, 401)
  } finally { await app.close(); await world.cleanup(); await prisma.$disconnect() }
})
