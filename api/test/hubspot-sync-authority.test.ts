import assert from 'node:assert/strict'
import test from 'node:test'
import Fastify from 'fastify'
import { registerApiErrorHandler } from '../src/lib/error-handler.js'
import { registerHubSpotSyncRoutes, type HubSpotSyncRouteDeps } from '../src/routes/hubspot-sync.js'
import { withSyncFixture } from './hubspot-sync-fixture.js'

const dbTest = process.env.DATABASE_URL ? test : test.skip

dbTest('HubSpot HTTP resolves nullable current team labels and preserves authority failure classes', async () =>
  withSyncFixture(async f => {
    let actor = f.actor
    const deps: HubSpotSyncRouteDeps = {
      prisma: f.prisma, encryptionKeyRing: f.deps.encryptionKeyRing, requireActorContext: () => actor,
      sharedModelClient: null, allowedCorsOrigins: new Set(['https://app.example.test']),
      config: { mode: 'hosted', integrations: { deepCrmMcpUrl: 'https://deepcrm.example.test/mcp' } },
      parseHeaderValue: value => Array.isArray(value) ? value[0] : value,
      isJsonContentType: request => request.headers['content-type']?.includes('application/json') ?? false,
    }
    const app = Fastify()
    let unexpected = false
    registerApiErrorHandler(app)
    registerHubSpotSyncRoutes(app, deps, { ...f.deps, readTeamName: async (...args) => {
      if (unexpected) throw new Error('fixture-private-detail')
      return f.authority.readTeamName(...args)
    } })
    try {
      const initial = await app.inject('/api/hubspot-sync')
      assert.equal(initial.statusCode, 200, initial.body)
      assert.equal(initial.json().data.teams[0].name, null)
      f.authority.teamLabels.set(f.team.externalTeamId!, 'Current UOA team')
      const renamed = await app.inject('/api/hubspot-sync')
      assert.equal(renamed.json().data.teams[0].name, 'Current UOA team')
      assert.equal((await f.prisma.team.findUniqueOrThrow({ where: { id: f.team.id } })).name, null)
      assert.ok(f.authority.reads() >= 3)
      actor = await f.authority.readActor(f.person.id, f.otherTeam)
      const other = await app.inject('/api/hubspot-sync')
      assert.deepEqual(other.json().data.teams.map((team: { id: string }) => team.id), [f.otherTeam.id])
      assert.equal(other.json().data.teams[0].connection, null)
      actor = f.actor
      f.person.authority.available = false
      const outage = await app.inject('/api/hubspot-sync')
      assert.equal(outage.statusCode, 503)
      assert.equal(outage.json().error.code, 'UOA_DIRECTORY_UNAVAILABLE')
      f.person.authority.available = true
      f.person.authority.teamRoles = {}
      const denied = await app.inject('/api/hubspot-sync')
      assert.equal(denied.statusCode, 403)
      assert.equal(denied.json().error.code, 'SCOPE_ENTITLEMENT_DENIED')
      f.person.authority.teamRoles[f.team.externalTeamId!] = 'owner'
      unexpected = true
      const unknown = await app.inject('/api/hubspot-sync')
      assert.equal(unknown.statusCode, 500)
      assert.equal(unknown.json().error.code, 'INTERNAL_ERROR')
      assert.ok(!unknown.body.includes('fixture-private-detail'))
    } finally { await app.close() }
  }))
