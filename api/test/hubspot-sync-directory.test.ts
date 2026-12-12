import assert from 'node:assert/strict'
import test from 'node:test'
import Fastify from 'fastify'
import { registerCommsCustomerReadRoutes } from '../src/routes/comms/customer-read.js'
import type { RouteDeps } from '../src/routes/types.js'
import { ring, withSyncFixture } from './hubspot-sync-fixture.js'

const dbTest = process.env.DATABASE_URL ? test : test.skip
dbTest('the live CRM directory accepts the shared forward pager, rejects backward and keeps team-bound continuation',
  async () => withSyncFixture(async (f) => {
    await f.prisma.commsCrmAuthority.create({ data: {
      organizationId: f.organization.id, teamId: f.team.id, provider: 'deepcrm',
      connectionRef: 'deepcrm-fixture', objectType: 'person', displayNameAttribute: 'name',
    } })
    const deps = {
      prisma: f.prisma, encryptionKeyRing: ring, requireActorContext: () => f.actor,
      config: { integrations: { deepCrmMcpUrl: 'https://deepcrm.example.test/mcp' } },
    } as unknown as RouteDeps
    let providerCalls = 0
    const app = Fastify()
    registerCommsCustomerReadRoutes(app, deps, async () => ({
      list: async () => { providerCalls++; return { records: [], nextCursor: 'provider-cursor' } },
    }) as never)
    try {
      const directory = await app.inject('/api/v1/comms/customers?direction=forward&limit=25')
      assert.equal(directory.statusCode, 200)
      assert.equal(directory.json().data.scopes[0].status, 'ready')
      const first = await app.inject(`/api/v1/comms/customers?teamId=${f.team.id}&direction=forward&limit=25`)
      assert.equal(first.statusCode, 200)
      assert.equal(first.json().data.nextCursor, 'provider-cursor')
      const next = await app.inject(
        `/api/v1/comms/customers?teamId=${f.team.id}&direction=forward&limit=25&cursor=provider-cursor`,
      )
      assert.equal(next.statusCode, 200)
      assert.equal(providerCalls, 3)
      for (const query of ['direction=backward', 'direction=forward&cursor=provider-cursor']) {
        const denied = await app.inject(`/api/v1/comms/customers?${query}`)
        assert.equal(denied.statusCode, 400)
        assert.equal(denied.json().error.code, 'VALIDATION_ERROR')
      }
      assert.equal(providerCalls, 3, 'a rejected direction or cross-team cursor reached the CRM')
    } finally { await app.close() }
  }),
)
