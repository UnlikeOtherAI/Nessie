import assert from 'node:assert/strict'
import test from 'node:test'
import type { PrismaClient } from '@prisma/client'
import { createDashboardMembership, resolveDashboardActor } from '../src/index.js'

const organizationId = '00000000-0000-4000-8000-000000000001'
const teamId = '00000000-0000-4000-8000-000000000002'
const userId = '00000000-0000-4000-8000-000000000003'

test('dashboard team membership reuses only an entitlement for the exact reader and selected team', async () => {
  let localMembershipReads = 0
  let storedIdentityReads = 0
  const prisma = {
    team: { findFirst: async () => ({ project: {
      organizationId, organization: { externalOrgId: 'uoa-org-1' },
    } }) },
    teamMember: { count: async () => { localMembershipReads += 1; return 1 } },
    organization: { findUnique: async () => ({ externalOrgId: 'uoa-org-1' }) },
    productAccountLink: { findUnique: async () => { storedIdentityReads += 1; return null } },
  } as unknown as PrismaClient
  const membership = createDashboardMembership(prisma, {
    authority: {
      teamId,
      liveEntitlements: { kind: 'uoa', organizationId, userId, organizationRole: 'member', teamRoles: {},
        teamIds: [teamId] },
    },
  })

  assert.equal(await membership.isTeamMember(userId, teamId), true)
  assert.equal(localMembershipReads, 0)
  assert.equal(storedIdentityReads, 0)
})

test('dashboard local team rows cannot authorize when UOA is configured without an org binding', async () => {
  const prior = process.env['UOA_DOMAIN']
  process.env['UOA_DOMAIN'] = 'auth.example'
  let localMembershipReads = 0
  try {
    const prisma = {
      team: { findFirst: async () => ({ project: {
        organizationId, organization: { externalOrgId: null },
      } }) },
      teamMember: { count: async () => { localMembershipReads += 1; return 1 } },
      organization: { findUnique: async () => ({ externalOrgId: null }) },
      organizationMember: { findFirst: async () => ({ role: 'owner' }) },
    } as unknown as PrismaClient
    const membership = createDashboardMembership(prisma, { authority: { teamId } })

    assert.equal(await membership.isTeamMember(userId, teamId), false)
    assert.equal(await resolveDashboardActor(prisma, { organizationId, userId }), null)
    assert.equal(localMembershipReads, 0)
  } finally {
    if (prior === undefined) delete process.env['UOA_DOMAIN']
    else process.env['UOA_DOMAIN'] = prior
  }
})
