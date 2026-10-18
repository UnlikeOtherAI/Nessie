import assert from 'node:assert/strict'
import { test } from 'node:test'
import type { CommsConnection, PrismaClient } from '@prisma/client'
import { authorizeCurrentCommsSync } from '../src/control/comms-sync-authority.js'

test('provider I/O retains exact captured account/source, mail consent and current local standing', async () => {
  const captured = { id: 'account', organizationId: 'org', ownerUserId: 'owner', teamId: 'team',
    provider: 'google' as const, externalUserId: 'mail@example.test', externalTenantId: 'example.test',
    authorizationOrigin: null }
  let current = { ...captured, status: 'active', grantedScopes: ['https://www.googleapis.com/auth/gmail.readonly'],
    disabledCapabilities: [] } as unknown as CommsConnection
  let checks = 0
  let active = true
  const prisma = {
    commsConnection: { findUnique: async () => current },
    organization: { findUnique: async () => ({ externalOrgId: null }) },
    user: { findUnique: async () => { checks++; return { uoaSub: null } } },
    team: { findFirst: async () => ({ externalOrgId: null, externalTeamId: null, systemManaged: false }) },
    organizationMember: { findFirst: async () => active ? { role: 'member', deactivatedAt: null } : null,
      findUnique: async () => active ? { role: 'member', deactivatedAt: null } : null },
    teamMember: { findUnique: async () => active ? { id: 'local-team-member' } : null },
  } as unknown as PrismaClient
  assert.equal(await authorizeCurrentCommsSync({ prisma }, captured), true)
  const admittedChecks = checks
  for (const patch of [{ status: 'disconnected' }, { ownerUserId: 'other' }, { teamId: 'other' },
    { externalUserId: 'other@example.test' }, { grantedScopes: [] }, { disabledCapabilities: ['gmail.read'] },
    { authorizationOrigin: { replacement: true } }]) {
    const before = current
    current = { ...current, ...patch } as CommsConnection
    assert.equal(await authorizeCurrentCommsSync({ prisma }, captured), false)
    current = before
  }
  assert.equal(checks, admittedChecks, 'stale resource/source rejected before human admission')
  active = false
  assert.equal(await authorizeCurrentCommsSync({ prisma }, captured), false)
})
