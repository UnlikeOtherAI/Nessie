import assert from 'node:assert/strict'
import test from 'node:test'
import type { PrismaClient } from '@prisma/client'
import { canRefreshDashboardSource } from './dashboard-source-authority.js'

const source = { organizationId: 'org', teamId: 'team', authorityUserId: 'author' }
const fixture = (input: { active?: boolean; role?: string; teamMember?: boolean; bound?: boolean } = {}) => {
  const queries: unknown[] = []
  return { queries, prisma: {
    organization: { findUnique: async () => ({ externalOrgId: input.bound ? 'uoa-org' : null }) },
    organizationMember: { findFirst: async () => input.active === false ? null : { id: 'membership', role: input.role ?? 'owner' } },
    productAccountLink: { findUnique: async () => null },
    team: { count: async (query: unknown) => { queries.push(query); return input.teamMember === false ? 0 : 1 } },
  } as unknown as PrismaClient }
}

test('refresh requires a live source author and selected team before any credential fetch', async () => {
  const { prisma, queries } = fixture()
  assert.equal(await canRefreshDashboardSource(prisma, source), true)
  assert.deepEqual(queries, [{ where: { id: 'team', project: { organizationId: 'org' },
    members: { some: { userId: 'author' } } } }])
  assert.equal(await canRefreshDashboardSource(prisma, { ...source, teamId: null }), false)
  assert.equal(await canRefreshDashboardSource(prisma, { ...source, authorityUserId: null }), false)
  assert.equal(await canRefreshDashboardSource(fixture({ active: false }).prisma, source), false)
  assert.equal(await canRefreshDashboardSource(fixture({ teamMember: false }).prisma, source), false)
  assert.equal(await canRefreshDashboardSource(fixture({ role: 'member' }).prisma, source), true,
    'ordinary team members retain the same source authority as the source service')
})

test('a UOA-bound source cannot fall back to stored local owner and team membership', async () => {
  const { prisma, queries } = fixture({ bound: true })
  assert.equal(await canRefreshDashboardSource(prisma, source), false)
  assert.deepEqual(queries, [])
})
