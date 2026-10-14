import assert from 'node:assert/strict'
import test from 'node:test'
import type { PrismaClient } from '@prisma/client'
import { canStartOAuthForInstance, mcpRoleFromRoles, storeInstanceSecret } from '../src/index.js'

test('known-role admission agrees with admin gates regardless of role order and refuses unknown authority', () => {
  assert.equal(mcpRoleFromRoles(['member', 'owner']), 'owner')
  assert.equal(mcpRoleFromRoles(['owner', 'member']), 'owner')
  assert.equal(mcpRoleFromRoles(['member', 'admin']), 'admin')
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
    authMethod: 'api_key', authConfig: { method: 'api_key', headerName: 'X-Key', valuePrefix: '' },
    secret: 'synthetic-key', shared: true,
  }), /outside your selected team/)
})

test('OAuth reach is checked inside the selected team even for an organisation owner', async () => {
  const prisma = {
    organizationMember: { findUnique: async () => ({ role: 'owner', deactivatedAt: null }) },
    teamMember: { findMany: async () => [] }, channelMember: { findMany: async () => [] },
    projectMember: { findMany: async () => [] },
    team: { findMany: async () => [{ id: 'team-a' }] },
    project: { findMany: async () => [{ id: 'project-a' }] },
    channel: { findMany: async () => [{ id: 'channel-a' }] },
  } as unknown as PrismaClient
  assert.equal(await canStartOAuthForInstance(prisma, 'org', 'person', {
    scopeType: 'channel', scopeId: 'channel-a',
  }, 'team-a'), true)
  assert.equal(await canStartOAuthForInstance(prisma, 'org', 'person', {
    scopeType: 'channel', scopeId: 'channel-b',
  }, 'team-a'), false)
  assert.equal(await canStartOAuthForInstance(prisma, 'org', 'person', {
    scopeType: 'channel', scopeId: 'channel-a',
  }, 'team-a', 'member'), false, 'a stale local owner row cannot widen a live demoted member’s scope')
  assert.equal(await canStartOAuthForInstance(prisma, 'org', 'person', {
    scopeType: 'channel', scopeId: 'channel-a',
  }, 'team-a', null), false, 'missing known live authority cannot fall back to the local owner')
  assert.equal(await canStartOAuthForInstance(prisma, 'org', 'person', {
    scopeType: 'user', scopeId: 'person',
  }, 'team-a'), true)
})
