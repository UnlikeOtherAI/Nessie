import assert from 'node:assert/strict'
import { test } from 'node:test'
import type { CommsConnection, PrismaClient } from '@prisma/client'
import type { resolveLiveEntitlementDecision } from '@nessie/runtime'
import { authorizeCurrentCommsSync } from '../src/control/comms-sync-authority.js'

test('native provider I/O rechecks captured account identity, mail consent and live owner reach', async () => {
  const captured = { id: 'account', organizationId: 'org', ownerUserId: 'owner', teamId: 'team',
    provider: 'google', externalUserId: 'owner@example.test', externalTenantId: 'example.test' }
  let current = { ...captured, status: 'active', grantedScopes: ['https://www.googleapis.com/auth/gmail.readonly'],
    locallyDisabledScopes: [] } as unknown as CommsConnection
  let checks = 0
  const prisma = { commsConnection: { findUnique: async () => current } } as unknown as PrismaClient
  type Resolver = typeof resolveLiveEntitlementDecision
  const resolve = (async () => {
    checks += 1
    return { status: 'allowed', entitlements: { kind: 'uoa', organizationId: 'org', userId: 'owner',
      organizationRole: 'member', teamIds: ['team'], teamRoles: {} } }
  }) as Resolver
  const deps = { prisma, resolveEntitlements: resolve }
  assert.equal(await authorizeCurrentCommsSync(deps, captured), true)
  for (const patch of [{ status: 'disconnected' }, { ownerUserId: 'other' }, { teamId: 'other' },
    { externalUserId: 'other@example.test' }, { grantedScopes: [] }, { locallyDisabledScopes: ['gmail.read'] }]) {
    const before = current
    current = { ...current, ...patch } as CommsConnection
    assert.equal(await authorizeCurrentCommsSync(deps, captured), false)
    current = before
  }
  assert.equal(checks, 1, 'stale accounts are rejected before querying human authority')
  await assert.rejects(authorizeCurrentCommsSync({ prisma,
    resolveEntitlements: (async () => ({ status: 'unavailable' })) as Resolver }, captured),
  /Live mail authority unavailable/)
})
