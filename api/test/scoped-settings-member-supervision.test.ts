import assert from 'node:assert/strict'
import test from 'node:test'
import Fastify from 'fastify'
import type { PrismaClient } from '@prisma/client'
import { ScopedSettingError, writeScopedSetting } from '@nessie/runtime'
import {
  MEMBER_AGENT_RULES_SETTING_KEY,
  MEMBER_SUPERVISION_SETTING_KEY,
  SUPERVISED_MEMBERS_GUIDANCE_SETTING_KEY,
  type AuthorizedActionContext,
} from '@nessie/schemas'

import { registerScopedSettingsRoutes } from '../src/routes/scoped-settings.js'
import type { RouteDeps } from '../src/routes/types.js'

/**
 * A member's supervision is changed only through its own route, which decides
 * who may change it and audits it (docs/standards/member-supervision.md). The
 * generic settings route refuses to write it at any scope and to read it at
 * all — its value names every team that supervises the person — before it
 * reads anything, for an owner too; the generic writer refuses it as well.
 */

const orgId = '8ac30000-0000-4000-8000-000000000001'
const userId = '8ac30000-0000-4000-8000-000000000002'
const actor: AuthorizedActionContext = {
  actor: { actorType: 'user', actorId: userId, roles: ['owner'] },
  tenant: { organizationId: orgId, projectId: null, teamId: null },
  actionContext: { requestId: 'scoped-settings-member-supervision' },
}

const appWithoutDatabase = () => {
  let touched = 0
  const prisma = new Proxy({}, { get: () => { touched += 1; throw new Error('No database access expected') } })
  const app = Fastify({ logger: false })
  registerScopedSettingsRoutes(app, { prisma: prisma as PrismaClient, requireActorContext: () => actor,
    requireUserActor: () => true } as unknown as RouteDeps)
  return { app, touched: () => touched }
}

for (const scope of ['organization', 'team', 'user'] as const) {
  test(`the generic route refuses a ${scope}-scope write of a member's supervision`, async () => {
    const { app, touched } = appWithoutDatabase()
    try {
      const response = await app.inject({
        method: 'PUT',
        url: `/api/v1/workflows/settings/scoped/${MEMBER_SUPERVISION_SETTING_KEY}`,
        payload: { scope, value: { anything: { ageBand: null } }, locked: false, userId },
      })
      assert.equal(response.statusCode, 400)
      assert.equal(response.json().error.code, 'SETTING_KEY_RESERVED')
      assert.equal(touched(), 0)
    } finally {
      await app.close()
    }
  })
}

test('the generic route refuses to read a member’s supervision', async () => {
  const { app, touched } = appWithoutDatabase()
  try {
    const response = await app.inject({
      method: 'GET', url: `/api/v1/workflows/settings/scoped?keys=${MEMBER_SUPERVISION_SETTING_KEY}&scope=user`,
    })
    assert.equal(response.statusCode, 403)
    assert.equal(response.json().error.code, 'RESERVED_SETTING')
    assert.equal(touched(), 0)
  } finally {
    await app.close()
  }
})

test('the generic writer refuses it before touching the database', async () => {
  const prisma = new Proxy({}, { get: () => { throw new Error('No database access expected') } })
  await assert.rejects(
    writeScopedSetting(prisma as PrismaClient, {
      organizationId: orgId, scope: 'user', userId, key: MEMBER_SUPERVISION_SETTING_KEY,
      value: {}, locked: false, updatedByUserId: userId,
    }),
    (error: unknown) => error instanceof ScopedSettingError && error.code === 'RESERVED_SETTING',
  )
})

/*
 * A member's agent rules and the supervised members' guidance: the same, for
 * the reason that matters most here — the member they are for must never read
 * the guidance text (docs/standards/member-agent-rules.md).
 */
for (const key of [MEMBER_AGENT_RULES_SETTING_KEY, SUPERVISED_MEMBERS_GUIDANCE_SETTING_KEY]) {
  test(`the generic route refuses to read or write ${key}`, async () => {
    const { app, touched } = appWithoutDatabase()
    try {
      for (const scope of ['organization', 'team', 'user'] as const) {
        const write = await app.inject({ method: 'PUT', url: `/api/v1/workflows/settings/scoped/${key}`,
          payload: { scope, value: { anything: true }, locked: false, userId } })
        assert.equal(write.statusCode, 400)
        assert.equal(write.json().error.code, 'SETTING_KEY_RESERVED')
      }
      const read = await app.inject({ method: 'GET', url: `/api/v1/workflows/settings/scoped?keys=${key}&scope=user` })
      assert.equal(read.statusCode, 403)
      assert.equal(read.json().error.code, 'RESERVED_SETTING')
      assert.equal(touched(), 0)
    } finally {
      await app.close()
    }
  })

  test(`the generic writer refuses ${key}`, async () => {
    const prisma = new Proxy({}, { get: () => { throw new Error('No database access expected') } })
    await assert.rejects(
      writeScopedSetting(prisma as PrismaClient, {
        organizationId: orgId, scope: 'user', userId, key, value: {}, locked: false, updatedByUserId: userId,
      }),
      (error: unknown) => error instanceof ScopedSettingError && error.code === 'RESERVED_SETTING',
    )
  })
}
