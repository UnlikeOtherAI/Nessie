import assert from 'node:assert/strict'
import test from 'node:test'
import Fastify from 'fastify'
import { registerBillingOrganisationRoutes } from '../src/routes/billing-organisation.js'
import { actorContext, env, prisma } from './uoa-billing-statement-fixtures.js'
import { organisationCapabilities, organisationOverview } from './uoa-billing-organisation-fixtures.js'

test('overview requires current UOA authority before reserving notification state', async (t) => {
  const previous = Object.fromEntries(Object.keys(env).map((key) => [key, process.env[key]]))
  Object.assign(process.env, env)
  try {
    for (const verdict of ['member', 'manager', 'unavailable'] as const) {
      const events: string[] = []
      const capability = organisationCapabilities()
      if (verdict === 'member') {
        capability.capabilities = { can_view_billing: false, can_manage_billing: false }
        Reflect.deleteProperty(capability, 'financial_scope')
      }
      const overview = organisationOverview()
      delete overview.sections.attention
      const fetchMock = t.mock.method(globalThis, 'fetch', async (input: string | URL | Request) => {
        const path = new URL(String(input)).pathname
        events.push(path)
        if (path === '/billing/v1/organisation/capabilities') {
          return Response.json(verdict === 'unavailable' ? { code: 'UNAVAILABLE' } : capability,
            { status: verdict === 'unavailable' ? 503 : 200 })
        }
        assert.equal(path, '/billing/v1/organisation/overview')
        return Response.json(overview)
      })
      const app = Fastify({ logger: false })
      registerBillingOrganisationRoutes(app, {
        prisma: { ...prisma(), billingOrganizationAttentionReconciliation: {
          upsert: async () => { events.push('reserve-generation'); return { generation: 1n } },
        } },
        // This fixture deliberately makes local roles disagree with UOA.
        requireActorContext: () => ({ ...actorContext,
          actor: { ...actorContext.actor, roles: verdict === 'manager' ? ['member'] : ['owner'] },
        }),
      } as never)
      try {
        const response = await app.inject({ method: 'GET', url: '/api/billing/overview?locale=en-GB' })
        assert.equal(response.statusCode, verdict === 'manager' ? 200 : verdict === 'member' ? 403 : 503,
          response.body)
        assert.deepEqual(events, ['/billing/v1/organisation/capabilities',
          ...(verdict === 'manager' ? ['reserve-generation', '/billing/v1/organisation/overview'] : []),
        ])
      } finally { await app.close(); fetchMock.mock.restore() }
    }
  } finally {
    for (const [key, value] of Object.entries(previous)) {
      if (value === undefined) delete process.env[key]
      else process.env[key] = value
    }
  }
})
