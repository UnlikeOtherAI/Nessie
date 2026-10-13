import assert from 'node:assert/strict'
import { test } from 'node:test'
import type { PrismaClient } from '@prisma/client'
import type { resolveLiveEntitlementDecision } from '@nessie/runtime'
import { authorizeMailEvents } from '../src/mail-event-authority.js'

const input = { organizationId: 'org', userId: 'owner', teamId: 'team' }
const prisma = {} as PrismaClient
type Resolver = typeof resolveLiveEntitlementDecision
const uoa = (overrides: Record<string, unknown> = {}): Resolver => (async (_prisma, request) => {
  assert.equal(request.allowStoredIdentity, true, 'the existing subject/epoch resolver owns unattended authorization')
  return { status: 'allowed', entitlements: { kind: 'uoa', organizationId: 'org', userId: 'owner',
    organizationRole: 'member', teamIds: ['team'], teamRoles: {}, ...overrides } }
}) as Resolver

test('UOA mail events require the exact owner and team; shared credential grantors must manage it', async () => {
  assert.equal(await authorizeMailEvents(prisma, input, uoa()), 'allowed')
  assert.equal(await authorizeMailEvents(prisma, input, uoa({ teamIds: ['other'] })), 'denied')
  assert.equal(await authorizeMailEvents(prisma, input, uoa({ userId: 'other' })), 'denied')
  assert.equal(await authorizeMailEvents(prisma, input, uoa({ organizationId: 'other' })), 'denied')
  assert.equal(await authorizeMailEvents(prisma, { ...input, requireManager: true }, uoa()), 'denied')
  assert.equal(await authorizeMailEvents(prisma, { ...input, requireManager: true }, uoa({ organizationRole: 'admin' })), 'allowed')
})

test('unavailable or revoked live authority never falls back to local membership', async () => {
  for (const status of ['denied', 'unavailable'] as const) {
    assert.equal(await authorizeMailEvents(prisma, input, (async () => ({ status })) as Resolver), status)
  }
  assert.equal(await authorizeMailEvents(prisma, { ...input, userId: null }, uoa()), 'denied')
})
