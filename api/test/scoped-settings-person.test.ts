import assert from 'node:assert/strict'
import test from 'node:test'
import Fastify from 'fastify'
import type { PrismaClient } from '@prisma/client'
import { ScopedSettingError, writeScopedSetting } from '@nessie/runtime'
import {
  DISMISSED_NOTICES_SETTING_KEY, FIRST_RUN_SETTING_KEY, FORM_OF_ADDRESS_SETTING_KEY, PERSON_COLOUR_SETTING_KEY,
  type AuthorizedActionContext,
} from '@nessie/schemas'

import { registerScopedSettingsRoutes } from '../src/routes/scoped-settings.js'
import type { RouteDeps } from '../src/routes/types.js'

/**
 * A person's colour and what agents call them are that person's own: the
 * route and the writer refuse an organisation or team row, a lock, a value
 * outside the palette or not one plain line, and a write naming somebody
 * else, an owner's included, before anything is read or written.
 */

const orgId = '8ac40000-0000-4000-8000-000000000001'
const teamId = '8ac40000-0000-4000-8000-000000000003'
const userId = '8ac40000-0000-4000-8000-000000000002'
const childId = '8ac40000-0000-4000-8000-000000000004'
const owner: AuthorizedActionContext = {
  actor: { actorType: 'user', actorId: userId, roles: ['owner'] },
  tenant: { organizationId: orgId, projectId: null, teamId },
  actionContext: { requestId: 'scoped-settings-person' },
}

const untouchable = () => {
  const state = { touched: 0 }
  const prisma = new Proxy({}, { get: () => { state.touched += 1; throw new Error('No database access expected') } })
  return { prisma: prisma as PrismaClient, state }
}

const cases = [
  { key: PERSON_COLOUR_SETTING_KEY, good: 'violet', bad: ['teal', '#ff00aa', 7] },
  { key: FORM_OF_ADDRESS_SETTING_KEY, good: 'Mrs Carter', bad: ['', ' Tom', 'Tom\nand more', 'x'.repeat(61), { name: 'Tom' }] },
  // Where a person is in a first run (the family's Setup) is theirs alone too.
  { key: FIRST_RUN_SETTING_KEY, good: { steps: { welcome: 'done' } },
    bad: [{ steps: { welcome: 'skipped' } }, { steps: { Welcome: 'done' } }, 'welcome'] },
  // The notices a person dismissed (family Home's rules line) are theirs alone too.
  { key: DISMISSED_NOTICES_SETTING_KEY, good: { notices: ['member-guidance'] },
    bad: [{ notices: ['Member guidance'] }, ['member-guidance'], { notices: [], extra: true }] },
] as const

for (const { key, good, bad } of cases) {
  const refusals = [
    { name: 'an organisation-wide value', payload: { scope: 'organization', value: good, locked: false }, code: 'SETTING_PERSONAL_ONLY' },
    { name: 'a team value', payload: { scope: 'team', teamId, value: good, locked: false }, code: 'SETTING_PERSONAL_ONLY' },
    { name: 'a lock on a personal value', payload: { scope: 'user', value: good, locked: true }, code: 'SETTING_PERSONAL_ONLY' },
    { name: 'another person\'s value', payload: { scope: 'user', userId: childId, value: good, locked: false }, code: 'SETTING_PERSONAL_ONLY' },
    ...bad.map((value) => ({ name: `the value ${JSON.stringify(value)}`, payload: { scope: 'user', value, locked: false }, code: 'VALIDATION_ERROR' })),
  ]
  for (const refusal of refusals) {
    test(`${key}: the settings route refuses ${refusal.name}, for an owner too`, async () => {
      const { prisma, state } = untouchable()
      const app = Fastify({ logger: false })
      registerScopedSettingsRoutes(app, { prisma, requireActorContext: () => owner, requireUserActor: () => true } as unknown as RouteDeps)
      try {
        const response = await app.inject({ method: 'PUT', url: `/api/v1/workflows/settings/scoped/${key}`, payload: refusal.payload })
        assert.equal(response.statusCode, 400)
        assert.equal(response.json().error.code, refusal.code)
        assert.equal(state.touched, 0)
      } finally {
        await app.close()
      }
    })
  }

  test(`${key}: the writer itself refuses any level but the person's own, a lock and an invalid value`, async () => {
    const { prisma, state } = untouchable()
    const base = { organizationId: orgId, key, updatedByUserId: userId }
    for (const input of [
      { ...base, scope: 'organization' as const, value: good, locked: false },
      { ...base, scope: 'team' as const, teamId, value: good, locked: false },
      { ...base, scope: 'organization' as const, value: null, locked: true },
      { ...base, scope: 'user' as const, userId, value: good, locked: true },
      ...bad.map((value) => ({ ...base, scope: 'user' as const, userId, value, locked: false })),
    ]) {
      await assert.rejects(writeScopedSetting(prisma, input as Parameters<typeof writeScopedSetting>[1]),
        (error: unknown) => error instanceof ScopedSettingError, JSON.stringify(input))
    }
    assert.equal(state.touched, 0)
  })
}
