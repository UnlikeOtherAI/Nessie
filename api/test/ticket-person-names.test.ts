import assert from 'node:assert/strict'
import test from 'node:test'
import type { PrismaClient } from '@prisma/client'
import { organizationPersonNames } from '../src/services/organization-person-names.js'
import { createUoaIdentityDirectory } from '../src/services/uoa-identity-directory.js'

const identity = { organizationId: 'org', subject: 'viewer', teamId: 'team', tokenVersion: 1 }
const prisma = {
  organization: { findUnique: async () => ({ externalOrgId: 'org' }) },
  organizationPrincipal: { findMany: async (input: { select: Record<string, unknown>; where: unknown }) => {
    assert.deepEqual(input.select, { userId: true, uoaSub: true }, 'bound people are enumerated through stable principal references')
    assert.deepEqual(input.where, { organizationId: 'local', userId: { in: ['owner', 'former'] }, uoaSub: { not: null } })
    return [{ userId: 'owner', uoaSub: 'subject' }, { userId: 'former', uoaSub: 'removed' }]
  } },
} as unknown as PrismaClient

test('ticket attribution uses active canonical UOA subjects, without a former-member profile fallback', async () => {
  const directory = createUoaIdentityDirectory({ loadPage: async () => ({
    items: [{ uoaSub: 'subject', displayName: 'Canonical person', email: 'canonical@example.test', orgRole: 'member' }],
    meta: { hasMore: false, nextCursor: null, prevCursor: null }, permissions: {},
  }) })
  const read = organizationPersonNames(prisma, { organizationId: 'local', uoaIdentity: identity }, directory)
  const names = await read(['owner', 'former'])
  assert.deepEqual([...names], [['owner', 'Canonical person']])
})

test('a missing or unavailable UOA session fails closed instead of serving copied names', async () => {
  const missing = organizationPersonNames(prisma, { organizationId: 'local', uoaIdentity: undefined })
  await assert.rejects(missing(['owner', 'former']), /current UOA session/)
  const wrongOrg = organizationPersonNames(prisma, { organizationId: 'local',
    uoaIdentity: { ...identity, organizationId: 'other' } })
  await assert.rejects(wrongOrg(['owner', 'former']), /current UOA session/)
  const directory = createUoaIdentityDirectory({ loadPage: async () => { throw new Error('provider offline') } })
  const offline = organizationPersonNames(prisma, { organizationId: 'local', uoaIdentity: identity }, directory)
  await assert.rejects(offline(['owner', 'former']), /provider offline/)
})
