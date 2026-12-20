import assert from 'node:assert/strict'
import test from 'node:test'
import type { PrismaClient } from '@prisma/client'
import { canAccessInstanceScope, canManageInstanceScope, canStartOAuthForInstance, listInstancesVisibleToUser,
  mcpRoleFromRoles, resolveMcpUserAccess, storeInstanceSecret } from '../src/index.js'

test('known-role admission agrees with admin gates regardless of role order and refuses unknown authority', () => {
  assert.equal(mcpRoleFromRoles(['member', 'owner']), 'owner')
  assert.equal(mcpRoleFromRoles(['owner', 'member']), 'owner')
  assert.equal(mcpRoleFromRoles(['member', 'admin']), 'admin')
  assert.equal(mcpRoleFromRoles(['lead']), 'admin', 'the existing UOA role alias keeps its admitted API standing')
  assert.equal(mcpRoleFromRoles([]), null)
  assert.equal(mcpRoleFromRoles(undefined), null)
  assert.equal(mcpRoleFromRoles(['unrecognized-role']), null)
})

test('a sibling-team secret is refused before the vault or credential table is written', async () => {
  const prisma = {} as PrismaClient
  await assert.rejects(storeInstanceSecret(prisma, {
    put: async () => { assert.fail('must not store an unauthorized credential') },
  }, {
    instance: { id: 'connection', scopeType: 'team', scopeId: 'team-b' },
    userId: 'person', access: { role: 'owner', teamIds: ['team-a'] },
    authMethod: 'api_key', defaultTransportConfig: {}, authConfig: { method: 'api_key', headerName: 'X-Key', valuePrefix: '' },
    secret: 'synthetic-key', shared: true,
  }), /outside your selected team/)
})

test('local OAuth reach uses current membership inside the selected team even for an owner', async () => {
  const prisma = {
    organization: { findUnique: async () => ({ externalOrgId: null }) },
    user: { findUnique: async () => ({ uoaSub: null }) },
    organizationMember: { findUnique: async () => ({ role: 'owner', deactivatedAt: null }) },
    teamMember: { findMany: async () => [] }, channelMember: { findMany: async () => [] },
    guestSetup: { count: async () => 0 },
    projectMember: { findMany: async () => [] },
    team: { findMany: async () => [{ id: 'team-a' }] },
    project: { findMany: async () => [{ id: 'project-a' }] },
    channel: { findMany: async () => [{ id: 'channel-a' }] },
  } as unknown as PrismaClient
  for (const standing of [undefined, null, 'member'] as const) {
    assert.equal(await canStartOAuthForInstance(prisma, 'org', 'person', {
      scopeType: 'channel', scopeId: 'channel-a',
    }, 'team-a', standing), true, 'the current local owner row is the authority in genuine local mode')
  }
  assert.equal(await canStartOAuthForInstance(prisma, 'org', 'person', {
    scopeType: 'channel', scopeId: 'channel-b',
  }, 'team-a'), false)
  assert.equal(await canStartOAuthForInstance(prisma, 'org', 'person', {
    scopeType: 'user', scopeId: 'person',
  }, 'team-a'), true)
})

test('bound OAuth refuses role-only reach without an original admitted receipt', async () => {
  const prisma = {
    organization: { findUnique: async () => ({ externalOrgId: 'org-uoa' }) },
    organizationMember: { findUnique: async () => { assert.fail('bound roles never come from local rows') } },
    teamMember: { findMany: async () => { assert.fail('no bound membership mirror') } },
    channelMember: { findMany: async () => { assert.fail('unadmitted caller has no product scope') } },
    guestSetup: { count: async () => 0 },
    projectMember: { findMany: async () => { assert.fail('unadmitted caller has no product scope') } },
  } as unknown as PrismaClient
  for (const [scopeId, role, expected] of [
    ['channel-a', 'owner', false], ['channel-b', 'owner', false], ['channel-a', 'member', false],
  ] as const) {
    assert.equal(await canStartOAuthForInstance(prisma, 'org', 'person', {
      scopeType: 'channel', scopeId,
    }, 'team-a', role), expected)
  }
  assert.equal(await canStartOAuthForInstance(prisma, 'org', 'person', {
    scopeType: 'user', scopeId: 'person',
  }, 'team-a', 'member'), false)
})

test('local demotion overrides stale owner, absent and null actor standing', async () => {
  let reads = 0
  const prisma = {
    organization: { findUnique: async () => ({ externalOrgId: null }) },
    user: { findUnique: async () => ({ uoaSub: null }) },
    organizationMember: { findUnique: async () => { reads += 1; return { role: 'member', deactivatedAt: null } } },
    teamMember: { findMany: async () => [] }, channelMember: { findMany: async () => [] },
    guestSetup: { count: async () => 0 },
    projectMember: { findMany: async () => [] },
  } as unknown as PrismaClient
  for (const standing of ['owner', undefined, null] as const) {
    const access = await resolveMcpUserAccess(prisma, 'org', 'person', 'team-a', standing)
    assert.equal(access.role, 'member')
    assert.equal(access.organizationAuthorized, true)
    assert.equal(canManageInstanceScope(access, 'person', 'organization', 'org'), false)
    assert.equal(canAccessInstanceScope(access, 'person', 'user', 'person'), true)
  }
  assert.equal(reads, 3)
})

test('local missing or deactivated membership removes every scope despite stale owner standing', async () => {
  for (const membership of [null, { role: 'owner', deactivatedAt: new Date() }]) {
    const prisma = {
      organization: { findUnique: async () => ({ externalOrgId: null }) },
    user: { findUnique: async () => ({ uoaSub: null }) },
      organizationMember: { findUnique: async () => membership },
    } as unknown as PrismaClient
    for (const standing of ['owner', undefined, null] as const) {
      const access = await resolveMcpUserAccess(prisma, 'org', 'person', 'team-a', standing)
      assert.equal(access.organizationAuthorized, false)
      assert.equal(access.role, null)
      assert.deepEqual(access.teamIds, [])
      for (const scopeType of ['user', 'organization', 'system']) {
        assert.equal(canAccessInstanceScope(access, 'person', scopeType, 'person'), false)
      }
    }
  }
})

test('a bound delegated caller without a live role never consults a local owner projection', async () => {
  const prisma = {
    organization: { findUnique: async () => ({ externalOrgId: 'org-uoa' }) },
    organizationMember: { findUnique: async () => { assert.fail('UOA-owned role must not come from local rows') } },
  } as unknown as PrismaClient
  for (const standing of [undefined, null]) {
    const access = await resolveMcpUserAccess(prisma, 'org', 'person', 'team-a', standing)
    assert.equal(access.organizationAuthorized, false)
    assert.equal(access.role, null)
    assert.deepEqual(access.projectIds, [])
    assert.deepEqual(await listInstancesVisibleToUser(prisma, 'org', 'person', access), [])
    for (const scopeType of ['user', 'organization', 'system']) {
      assert.equal(canAccessInstanceScope(access, 'person', scopeType, 'person'), false)
      assert.equal(await canStartOAuthForInstance(prisma, 'org', 'person', {
        scopeType, scopeId: 'person',
      }, 'team-a', standing), false)
    }
  }
})
