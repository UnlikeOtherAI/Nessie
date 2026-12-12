import assert from 'node:assert/strict'
import test from 'node:test'
import Fastify from 'fastify'
import type { PrismaClient } from '@prisma/client'
import { TEAM_INTERFACE_SETTING_KEY, type AuthorizedActionContext } from '@nessie/schemas'

import { registerScopedSettingsRoutes } from '../src/routes/scoped-settings.js'
import type { RouteDeps } from '../src/routes/types.js'

/**
 * A team's interface is set when the team is created. The generic settings
 * route refuses to write it at any scope, for an owner too, before it reads or
 * writes anything.
 */

const orgId = '8ac20000-0000-4000-8000-000000000001'
const teamId = '8ac20000-0000-4000-8000-000000000003'
const actor: AuthorizedActionContext = {
  actor: { actorType: 'user', actorId: '8ac20000-0000-4000-8000-000000000002', roles: ['owner'] },
  tenant: { organizationId: orgId, projectId: null, teamId: null },
  actionContext: { requestId: 'scoped-settings-team-interface' },
}

for (const scope of ['organization', 'team', 'user'] as const) {
  test(`the generic route refuses a ${scope}-scope write of the team interface`, async () => {
    let touched = 0
    const prisma = new Proxy({}, { get: () => { touched += 1; throw new Error('No database access expected') } })
    const app = Fastify({ logger: false })
    registerScopedSettingsRoutes(app, { prisma: prisma as PrismaClient, requireActorContext: () => actor,
      requireUserActor: () => true } as unknown as RouteDeps)
    try {
      const response = await app.inject({
        method: 'PUT',
        url: `/api/v1/workflows/settings/scoped/${TEAM_INTERFACE_SETTING_KEY}`,
        payload: { scope, value: 'family', locked: false, ...(scope === 'team' ? { teamId } : {}) },
      })
      assert.equal(response.statusCode, 400)
      assert.equal(response.json().error.code, 'SETTING_KEY_RESERVED')
      assert.equal(touched, 0)
    } finally {
      await app.close()
    }
  })
}
