import assert from 'node:assert/strict'
import test from 'node:test'

import Fastify from 'fastify'
import type { PrismaClient } from '@prisma/client'

import { registerAuthRoutes } from '../src/routes/auth.js'
import { createActorContextFromClaims } from '../src/services/auth.js'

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
 * it as the merge base and user.update writes it back, mirroring a row.
 */
const makeApp = (initialPreferences: Record<string, unknown>) => {
  const state = { stored: initialPreferences }

  const prisma = {
    user: {
      update: async ({ data }: { data: { preferences: Record<string, unknown> } }) => {
        state.stored = data.preferences
        return { id: userId, email: 'owner@example.com', displayName: 'Owner', preferences: state.stored }
      },
    },
    organizationMember: { findMany: async () => [] },
    projectMember: { findMany: async () => [] },
    teamMember: { findMany: async () => [] },
  } as unknown as PrismaClient

  const app = Fastify({ logger: false })
  registerAuthRoutes(app, {
    prisma,
    config: { mode: 'local', auth: { autoRedirectToSso: false }, automaticMembership: { enabled: false } },
    authenticateRequest: async () => ({
      actorContext: createActorContextFromClaims(claims),
      authority: 'selected-team',
      claims,
      me: null,
      selectedTeamAdmitted: true,
      user: {
        id: userId,
        email: 'owner@example.com',
        displayName: 'Owner',
        preferences: state.stored,
        superAdmin: false,
      },
    }),
  } as unknown as Parameters<typeof registerAuthRoutes>[1])

  return { app, state }
}

test(
  'PATCH /api/auth/me/preferences merges the push slice without dropping appearance keys',
  { timeout: 180_000 },
  async (t) => {
  const { app, state } = makeApp({ theme: 'nebula', fontScale: 'medium' })
  t.after(async () => { await app.close() })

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
})

test(
  'PATCH /api/auth/me/preferences keeps the Clients attention switch off across an unrelated save',
  { timeout: 180_000 },
  async (t) => {
  const { app, state } = makeApp({ theme: 'nebula' })
  t.after(async () => { await app.close() })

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
})

test(
  'PATCH /api/auth/me/preferences clears a key when sent as null',
  { timeout: 180_000 },
  async (t) => {
  const { app, state } = makeApp({
    theme: 'forest',
    pushEnabled: true,
    pushQuietHours: { start: '22:00', end: '07:00', timezone: 'Europe/London' },
  })
  t.after(async () => { await app.close() })

  const response = await app.inject({
    method: 'PATCH',
    url: '/api/auth/me/preferences',
    payload: { pushQuietHours: null },
  })

  assert.equal(response.statusCode, 200)
  assert.deepEqual(state.stored, { theme: 'forest', pushEnabled: true })
})

test(
  'PATCH /api/auth/me/preferences sets only the fontScale slice, preserving push',
  { timeout: 180_000 },
  async (t) => {
  const { app, state } = makeApp({ pushEnabled: false, theme: 'ocean' })
  t.after(async () => { await app.close() })

  const response = await app.inject({
    method: 'PATCH',
    url: '/api/auth/me/preferences',
    payload: { fontScale: 'large' },
  })

  assert.equal(response.statusCode, 200)
  assert.deepEqual(state.stored, { pushEnabled: false, theme: 'ocean', fontScale: 'large' })
})

test(
  'PATCH /api/auth/me/preferences stores focus mode without replacing other preferences',
  { timeout: 180_000 },
  async (t) => {
  const { app, state } = makeApp({ pushEnabled: true, theme: 'graphite' })
  t.after(async () => { await app.close() })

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
})

test(
  'PATCH /api/auth/me/preferences stores the navigation style beside the other preferences',
  { timeout: 180_000 },
  async (t) => {
  const { app, state } = makeApp({ theme: 'nessie', fontScale: 'large' })
  t.after(async () => { await app.close() })

  const response = await app.inject({
    method: 'PATCH',
    url: '/api/auth/me/preferences',
    payload: { navigationStyle: 'tree' },
  })

  assert.equal(response.statusCode, 200)
  assert.deepEqual(state.stored, { theme: 'nessie', fontScale: 'large', navigationStyle: 'tree' })
  assert.equal(response.json().data.user.preferences.navigationStyle, 'tree')
})

test(
  'PATCH /api/auth/me/preferences stores the agent setup mode beside the other preferences',
  { timeout: 180_000 },
  async (t) => {
  const { app, state } = makeApp({ theme: 'forest', navigationStyle: 'tree', pushEnabled: false })
  t.after(async () => { await app.close() })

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
})

test(
  'PATCH /api/auth/me/preferences refuses a navigation style it does not know',
  { timeout: 180_000 },
  async (t) => {
  const { app, state } = makeApp({ navigationStyle: 'tree' })
  t.after(async () => { await app.close() })

  const response = await app.inject({
    method: 'PATCH',
    url: '/api/auth/me/preferences',
    payload: { navigationStyle: 'columns' },
  })

  assert.equal(response.statusCode, 400)
  assert.deepEqual(state.stored, { navigationStyle: 'tree' })
})
