import assert from 'node:assert/strict'
import test from 'node:test'
import Fastify from 'fastify'
import type { PrismaClient } from '@prisma/client'
import { ScopedSettingError, writeScopedSetting } from '@nessie/runtime'
import { CALENDAR_VISIBILITY_SETTING_KEY, type AuthorizedActionContext } from '@nessie/schemas'

import { registerScopedSettingsRoutes } from '../src/routes/scoped-settings.js'
import type { RouteDeps } from '../src/routes/types.js'

/**
 * What teammates see of a person's calendar is that person's own choice: the
 * route and the writer both refuse an organisation or team row, a lock, and a
 * value that is not one of the three, before anything is read or written.
 */

const orgId = '8ac30000-0000-4000-8000-000000000001'
const teamId = '8ac30000-0000-4000-8000-000000000003'
const userId = '8ac30000-0000-4000-8000-000000000002'
const actor: AuthorizedActionContext = {
  actor: { actorType: 'user', actorId: userId, roles: ['owner'] },
  tenant: { organizationId: orgId, projectId: null, teamId },
  actionContext: { requestId: 'scoped-settings-calendar-visibility' },
}

const untouchable = () => {
  const state = { touched: 0 }
  const prisma = new Proxy({}, { get: () => { state.touched += 1; throw new Error('No database access expected') } })
  return { prisma: prisma as PrismaClient, state }
}

const refusals = [
  { name: 'an organisation-wide value', payload: { scope: 'organization', value: 'everything', locked: false }, code: 'SETTING_PERSONAL_ONLY' },
  { name: 'a team value', payload: { scope: 'team', teamId, value: 'everything', locked: false }, code: 'SETTING_PERSONAL_ONLY' },
  { name: 'a lock on a personal value', payload: { scope: 'user', value: 'busy', locked: true }, code: 'SETTING_PERSONAL_ONLY' },
  { name: 'a value that is not a choice', payload: { scope: 'user', value: 'all', locked: false }, code: 'VALIDATION_ERROR' },
] as const

for (const refusal of refusals) {
  test(`the settings route refuses ${refusal.name}, for an owner too`, async () => {
    const { prisma, state } = untouchable()
    const app = Fastify({ logger: false })
    registerScopedSettingsRoutes(app, { prisma, requireActorContext: () => actor, requireUserActor: () => true } as unknown as RouteDeps)
    try {
      const response = await app.inject({
        method: 'PUT', url: `/api/v1/workflows/settings/scoped/${CALENDAR_VISIBILITY_SETTING_KEY}`, payload: refusal.payload,
      })
      assert.equal(response.statusCode, 400)
      assert.equal(response.json().error.code, refusal.code)
      assert.equal(state.touched, 0)
    } finally {
      await app.close()
    }
  })
}

test('the writer itself refuses any level but the person\'s own, a lock and an unknown value', async () => {
  const { prisma, state } = untouchable()
  const base = { organizationId: orgId, key: CALENDAR_VISIBILITY_SETTING_KEY, updatedByUserId: userId }
  for (const input of [
    { ...base, scope: 'organization' as const, value: 'everything', locked: false },
    { ...base, scope: 'team' as const, teamId, value: 'everything', locked: false },
    { ...base, scope: 'organization' as const, value: null, locked: true },
    { ...base, scope: 'user' as const, userId, value: 'busy', locked: true },
    { ...base, scope: 'user' as const, userId, value: 'EVERYTHING', locked: false },
  ]) {
    await assert.rejects(writeScopedSetting(prisma, input), (error: unknown) => error instanceof ScopedSettingError,
      JSON.stringify(input))
  }
  assert.equal(state.touched, 0)
})
