import assert from 'node:assert/strict'
import test from 'node:test'
import Fastify from 'fastify'
import { ownClientFixture } from '../../packages/mcp-manage/test/own-oauth-client-fixture.js'
import { registerAppsConnectRoutes, type AppsConnectDeps } from '../src/routes/apps-connect.js'

const dbTest = process.env.DATABASE_URL ? test : test.skip

dbTest('Apps client setup seals credentials and starts sign-in on the same pending connection', async t => {
  const f = await ownClientFixture(t)
  let actor = f.context.actorContext
  const app = Fastify()
  t.after(() => app.close())
  registerAppsConnectRoutes(app, { prisma: f.prisma,
    config: { mode: 'selfHosted', api: { publicUrl: 'https://api.example.test', rateLimit: {
      mcpOauthIp: { max: 100, windowMs: 60_000 } } } },
    rateLimiter: { guard: async () => ({ allowed: true }) }, requireActorContext: () => actor,
    oauthSecretStore: f.secretStore, secretResolver: f.secretResolver, oauthStateStore: f.stateStore,
    oauthDiscovery: { fetchImpl: f.fetchImpl },
  } as unknown as AppsConnectDeps)
  const payload = { clientId: 'synthetic-client-id', clientSecret: 'synthetic-secret' }
  const response = await app.inject({ method: 'POST',
    url: `/api/app-connections/${f.instance.id}/oauth-client`, payload })
  assert.equal(response.statusCode, 200, response.body)
  assert.equal(response.json().data.status, 'authorize')
  assert.equal(response.json().data.connectionId, f.instance.id)
  assert.equal(response.body.includes(payload.clientSecret), false)
  assert.equal(response.body.includes('oauthClientRef'), false)
  assert.equal(await f.prisma.mcpServerInstance.count({ where: { catalogEntryId: f.catalog.id } }), 1)
  const saved = await f.prisma.mcpServerInstance.findUniqueOrThrow({ where: { id: f.instance.id } })
  const writes = f.refs.length
  actor = await f.actorFor(f.other.id)
  const refused = await app.inject({ method: 'POST',
    url: `/api/app-connections/${f.instance.id}/oauth-client`, payload })
  assert.equal(refused.statusCode, 403, refused.body)
  assert.equal(f.refs.length, writes)
  assert.deepEqual(await f.prisma.mcpServerInstance.findUnique({ where: { id: f.instance.id } }), saved)
})
