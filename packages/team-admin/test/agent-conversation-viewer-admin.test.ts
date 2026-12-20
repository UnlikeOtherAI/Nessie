import assert from 'node:assert/strict'
import test from 'node:test'

import type { PrismaClient } from '@prisma/client'
import type { LiveEntitlements } from '@nessie/runtime'

import { resolveViewerIsOrganizationAdmin } from '../src/agent-conversation-filters.js'

/** Live entitlements decide first; the caller's flag only stands in for none. */

type Row = { role: string; deactivatedAt: Date | null }

const membership = (row: Row | null) => ({
  organizationMember: {
    findFirst: async (args: { where: { deactivatedAt?: null } }) => {
      if (!row) return null
      if ('deactivatedAt' in args.where && row.deactivatedAt !== null) return null
      return { role: row.role }
    },
  },
}) as unknown as Pick<PrismaClient, 'organizationMember'>

const ask = (row: Row | null, input: { isOrganizationAdmin?: boolean; liveEntitlements?: LiveEntitlements }) =>
  resolveViewerIsOrganizationAdmin(membership(row), { organizationId: 'org', userId: 'user', ...input })

const uoa = (organizationRole: string): LiveEntitlements => ({
  kind: 'uoa', organizationId: 'org', organizationRole, teamIds: [], teamRoles: {}, userId: 'user',
})
const local: LiveEntitlements = { kind: 'local', organizationId: 'org', userId: 'user' }
const admin: Row = { role: 'admin', deactivatedAt: null }
const member: Row = { role: 'member', deactivatedAt: null }

test('denied is never an admin, whatever the caller says', async () => {
  assert.equal(await ask(admin, { isOrganizationAdmin: true, liveEntitlements: { kind: 'denied' } }), false)
})

test('UOA answers with its role over the caller\'s flag', async () => {
  assert.equal(await ask(admin, { isOrganizationAdmin: true, liveEntitlements: uoa('member') }), false)
  assert.equal(await ask(member, { isOrganizationAdmin: false, liveEntitlements: uoa('admin') }), true)
})

test('local reads a membership that is not deactivated, over the caller\'s flag', async () => {
  assert.equal(await ask(member, { isOrganizationAdmin: true, liveEntitlements: local }), false)
  assert.equal(await ask({ role: 'admin', deactivatedAt: new Date() }, { liveEntitlements: local }), false,
    'a deactivated admin is no admin')
  assert.equal(await ask(admin, { liveEntitlements: local }), true)
})

test('without live entitlements the caller\'s flag counts, then the membership', async () => {
  assert.equal(await ask(member, { isOrganizationAdmin: true }), true)
  assert.equal(await ask(admin, { isOrganizationAdmin: false }), false)
  assert.equal(await ask(admin, {}), true)
  assert.equal(await ask({ role: 'owner', deactivatedAt: new Date() }, {}), false)
})
