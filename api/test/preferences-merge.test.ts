import assert from 'node:assert/strict'
import test from 'node:test'

import Fastify from 'fastify'
import type { PrismaClient } from '@prisma/client'

import { registerAuthRoutes } from '../src/routes/auth.js'

const userId = '00000000-0000-4000-8000-00000000000a'
const organizationId = '00000000-0000-4000-8000-000000000001'
const projectId = '00000000-0000-4000-8000-000000000002'
const teamId = '00000000-0000-4000-8000-000000000003'

const claims = {
  sub: userId,
  org: organizationId,
  proj: projectId,
  team: teamId,
  roles: ['owner'],
  providerId: 'local',
  providerType: 'local-bootstrap',
  sid: 'session-1',
  iat: 1700000000,
  exp: 1700086400,
}

/**
 * Drives the real PATCH /api/auth/me/preferences handler with a Prisma double.
 * `stored` is the single source of truth: the mocked authenticateRequest reads
 * it for the session; the SQL double applies the atomic key patch to its current row.
 */
const makeApp = (initialPreferences: Record<string, unknown>) => {
  const notifications: unknown[] = []
  const state = { stored: initialPreferences, notifications }

  const prisma = {
    $executeRaw: async (sql: TemplateStringsArray, removed: string[], values: string, id: string) => {
      assert.match(sql.join('?'), /UPDATE "users" SET "preferences"/)
      assert.equal(id, userId)
      const next = { ...state.stored }
      for (const key of removed) delete next[key]
      Object.assign(next, JSON.parse(values))
      state.stored = next
      return 1
    },
    user: {
      findUniqueOrThrow: async () => {
        return { id: userId, email: 'owner@example.com', displayName: 'Owner', preferences: state.stored }
      },
    },
    organizationMember: { findMany: async () => [] },
    projectMember: { findMany: async () => [] },
    teamMember: { findMany: async () => [] },
    guestSetup: { count: async () => 0 },
    teamSectionRule: { findMany: async () => [] },
    scopedSetting: { findMany: async () => [] },
  } as unknown as PrismaClient

  const app = Fastify({ logger: false })
  registerAuthRoutes(app, {
    prisma,
    realtimeHub: { publishWs: async (scopes: unknown, event: unknown) => {
      notifications.push({ scopes, event, saved: { ...state.stored } })
    } },
    config: { mode: 'local', auth: { autoRedirectToSso: false }, automaticMembership: { enabled: false },
      teamData: { enabled: false } },
    authenticateRequest: async () => ({
      user: { id: userId, preferences: state.stored },
      claims,
      actorContext: { tenant: { organizationId, teamId } },
    }),
  } as unknown as Parameters<typeof registerAuthRoutes>[1])

  return { app, state }
}

test('PATCH /api/auth/me/preferences merges the push slice without dropping appearance keys', async () => {
  const { app, state } = makeApp({ theme: 'nebula', fontScale: 'medium' })

  const response = await app.inject({
    method: 'PATCH',
    url: '/api/auth/me/preferences',
    payload: {
      pushEnabled: false,
      pushQuietHours: { start: '22:00', end: '07:00', timezone: 'Europe/London' },
    },
  })

  assert.equal(response.statusCode, 200)
  assert.deepEqual(state.stored, {
    theme: 'nebula',
    fontScale: 'medium',
    pushEnabled: false,
    pushQuietHours: { start: '22:00', end: '07:00', timezone: 'Europe/London' },
  })
  assert.deepEqual(response.json().data.user.preferences, state.stored)
  await app.close()
})

test('PATCH /api/auth/me/preferences keeps the Clients attention switch off across an unrelated save', async () => {
  const { app, state } = makeApp({ theme: 'nebula' })

  const off = await app.inject({
    method: 'PATCH',
    url: '/api/auth/me/preferences',
    payload: { pushClientsAttention: false },
  })
  assert.equal(off.statusCode, 200)
  assert.deepEqual(state.stored, { theme: 'nebula', pushClientsAttention: false })

  // A save that does not name the switch must not re-enable it: the body is
  // parsed with the preferences schema, so a Zod default there would write
  // `true` back on every save of any other setting.
  const unrelated = await app.inject({
    method: 'PATCH',
    url: '/api/auth/me/preferences',
    payload: { theme: 'forest' },
  })
  assert.equal(unrelated.statusCode, 200)
  assert.deepEqual(state.stored, { theme: 'forest', pushClientsAttention: false })
  await app.close()
})

test('PATCH /api/auth/me/preferences clears a key when sent as null', async () => {
  const { app, state } = makeApp({
    theme: 'forest',
    pushEnabled: true,
    pushQuietHours: { start: '22:00', end: '07:00', timezone: 'Europe/London' },
  })

  const response = await app.inject({
    method: 'PATCH',
    url: '/api/auth/me/preferences',
    payload: { pushQuietHours: null },
  })

  assert.equal(response.statusCode, 200)
  assert.deepEqual(state.stored, { theme: 'forest', pushEnabled: true })
  await app.close()
})

test('PATCH /api/auth/me/preferences sets only the fontScale slice, preserving push', async () => {
  const { app, state } = makeApp({ pushEnabled: false, theme: 'ocean' })

  const response = await app.inject({
    method: 'PATCH',
    url: '/api/auth/me/preferences',
    payload: { fontScale: 'large' },
  })

  assert.equal(response.statusCode, 200)
  assert.deepEqual(state.stored, { pushEnabled: false, theme: 'ocean', fontScale: 'large' })
  await app.close()
})

test('PATCH /api/auth/me/preferences stores focus mode without replacing other preferences', async () => {
  const { app, state } = makeApp({ pushEnabled: true, theme: 'graphite' })

  const response = await app.inject({
    method: 'PATCH',
    url: '/api/auth/me/preferences',
    payload: { focusModeEnabled: true },
  })

  assert.equal(response.statusCode, 200)
  assert.deepEqual(state.stored, {
    focusModeEnabled: true,
    pushEnabled: true,
    theme: 'graphite',
  })
  await app.close()
})

test('PATCH /api/auth/me/preferences stores the navigation style beside the other preferences', async () => {
  const { app, state } = makeApp({ theme: 'nessie', fontScale: 'large' })

  const response = await app.inject({
    method: 'PATCH',
    url: '/api/auth/me/preferences',
    payload: { navigationStyle: 'tree' },
  })

  assert.equal(response.statusCode, 200)
  assert.deepEqual(state.stored, { theme: 'nessie', fontScale: 'large', navigationStyle: 'tree' })
  assert.equal(response.json().data.user.preferences.navigationStyle, 'tree')
  await app.close()
})

test('PATCH /api/auth/me/preferences stores the agent setup mode beside the other preferences', async () => {
  const { app, state } = makeApp({ theme: 'forest', navigationStyle: 'tree', pushEnabled: false })

  const advanced = await app.inject({
    method: 'PATCH',
    url: '/api/auth/me/preferences',
    payload: { agentSetupMode: 'advanced' },
  })
  assert.equal(advanced.statusCode, 200)
  assert.deepEqual(state.stored, {
    agentSetupMode: 'advanced', navigationStyle: 'tree', pushEnabled: false, theme: 'forest',
  })
  assert.equal(advanced.json().data.user.preferences.agentSetupMode, 'advanced')

  // Switching back keeps every other key, and an unrelated save keeps the mode.
  await app.inject({ method: 'PATCH', url: '/api/auth/me/preferences', payload: { agentSetupMode: 'simple' } })
  await app.inject({ method: 'PATCH', url: '/api/auth/me/preferences', payload: { fontScale: 'small' } })
  assert.deepEqual(state.stored, {
    agentSetupMode: 'simple', fontScale: 'small', navigationStyle: 'tree', pushEnabled: false, theme: 'forest',
  })

  const unknown = await app.inject({
    method: 'PATCH',
    url: '/api/auth/me/preferences',
    payload: { agentSetupMode: 'assistant' },
  })
  assert.equal(unknown.statusCode, 400)
  assert.equal((state.stored as { agentSetupMode?: string }).agentSetupMode, 'simple')
  await app.close()
})

test('PATCH /api/auth/me/preferences refuses a navigation style it does not know', async () => {
  const { app, state } = makeApp({ navigationStyle: 'tree' })

  const response = await app.inject({
    method: 'PATCH',
    url: '/api/auth/me/preferences',
    payload: { navigationStyle: 'columns' },
  })

  assert.equal(response.statusCode, 400)
  assert.deepEqual(state.stored, { navigationStyle: 'tree' })
  await app.close()
})

test('appearance changes notify only the signed-in user after saving, including switching Focus off', async t => {
  const { app, state } = makeApp({})
  t.after(() => app.close())
  for (const patch of [{ theme: 'midnight' }, { focusModeEnabled: true }, { focusModeEnabled: false }]) {
    const before = state.notifications.length
    const response = await app.inject({ method: 'PATCH', url: '/api/auth/me/preferences', payload: patch })
    assert.equal(response.statusCode, 200)
    assert.deepEqual(state.notifications.slice(before), [{
      scopes: [{ kind: 'user', organizationId, userId }],
      event: { event: 'appearance.updated', data: { source: 'preferences' } }, saved: state.stored,
    }])
  }
  for (const [payload, status] of [[{ pushEnabled: false }, 200], [{ theme: 'invalid-theme' }, 400]] as const) {
    assert.equal((await app.inject({ method: 'PATCH', url: '/api/auth/me/preferences', payload })).statusCode, status)
  }
  assert.equal(state.notifications.length, 3)
})
