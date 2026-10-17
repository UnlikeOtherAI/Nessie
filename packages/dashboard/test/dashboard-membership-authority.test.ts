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

test('dashboard project grants still require current selected-team membership', async () => {
  let projectGrantReads = 0
  const prisma = {
    project: { findUnique: async () => ({ teamId, teams: [] }) },
    team: { findFirst: async () => ({ project: {
      organizationId, organization: { externalOrgId: 'uoa-org-1' },
    } }) },
    organization: { findUnique: async () => ({ externalOrgId: 'uoa-org-1' }) },
    productAccountLink: { findUnique: async () => null },
    projectMember: { count: async () => { projectGrantReads += 1; return 1 } },
  } as unknown as PrismaClient
  const membership = createDashboardMembership(prisma, {
    authority: { teamId, liveEntitlements: { kind: 'uoa', organizationId, userId,
      organizationRole: 'member', teamRoles: {}, teamIds: [] } },
  })

  assert.equal(await membership.isProjectMember(userId, 'project-id'), false)
  assert.equal(projectGrantReads, 0)
})

test('bound channel membership keeps healthy exact-team access and refuses a different project team', async () => {
  let channelGrantReads = 0
  const prisma = {
    channel: { findFirst: async () => ({ dashboardId: null, organizationId, projectId: 'project-id',
      organization: { externalOrgId: 'uoa-org-1' } }) },
    team: { count: async () => 1 },
    project: { findUnique: async () => ({ teamId, teams: [] }) },
    channelMember: { count: async () => { channelGrantReads += 1; return 1 } },
    organization: { findUnique: async () => ({ externalOrgId: 'uoa-org-1' }) },
  } as unknown as PrismaClient
  const membership = createDashboardMembership(prisma, {
    authority: { teamId, liveEntitlements: { kind: 'uoa', organizationId, userId,
      organizationRole: 'member', teamRoles: {}, teamIds: [teamId] } },
  })
  assert.equal(await membership.isChannelMember(userId, 'channel-id'), true)
  assert.equal(channelGrantReads, 1)

  const mismatched = {
    ...prisma,
    project: { findUnique: async () => ({ teamId: 'other-team', teams: [] }) },
    channelMember: { count: async () => { channelGrantReads += 1; return 1 } },
  } as unknown as PrismaClient
  assert.equal(await createDashboardMembership(mismatched, { authority: { teamId } })
    .isChannelMember(userId, 'channel-id'), false)
  assert.equal(channelGrantReads, 1)
})

test('local dashboard-channel checks do not dereference absent UOA entitlements', async () => {
  const prior = process.env['UOA_DOMAIN']
  delete process.env['UOA_DOMAIN']
  const prisma = {
    channel: { findFirst: async () => ({ dashboardId: 'dashboard-id', organizationId, projectId: 'project-id',
      organization: { externalOrgId: null } }) },
    team: { count: async () => 1 },
    organization: { findUnique: async () => ({ externalOrgId: null }) },
    organizationMember: { findFirst: async () => ({ role: 'member' }) },
    dashboard: { findFirst: async () => null },
  } as unknown as PrismaClient
  try {
    const membership = createDashboardMembership(prisma, { authority: { teamId } })
    assert.equal(await membership.isChannelMember(userId, 'channel-id'), false)
  } finally {
    if (prior === undefined) delete process.env['UOA_DOMAIN']
    else process.env['UOA_DOMAIN'] = prior
  }
})

test('a tenant bound while resolving a local dashboard actor does not keep local authority', async () => {
  const prior = process.env['UOA_DOMAIN']
  delete process.env['UOA_DOMAIN']
  let organizationReads = 0
  try {
    const prisma = {
      organization: { findUnique: async () => ({ externalOrgId: organizationReads++ === 0 ? null : 'uoa-org-1' }) },
      organizationMember: { findFirst: async () => ({ role: 'owner' }) },
    } as unknown as PrismaClient

    assert.equal(await resolveDashboardActor(prisma, { organizationId, userId }), null)
    assert.equal(organizationReads, 2)
  } finally {
    if (prior === undefined) delete process.env['UOA_DOMAIN']
    else process.env['UOA_DOMAIN'] = prior
  }
})

test('a deleted tenant cannot leave local team membership authoritative', async () => {
  const prior = process.env['UOA_DOMAIN']
  delete process.env['UOA_DOMAIN']
  try {
    const prisma = {
      team: { findFirst: async () => ({ project: {
        organizationId, organization: { externalOrgId: null },
      } }) },
      teamMember: { count: async () => 1 },
      organization: { findUnique: async () => null },
    } as unknown as PrismaClient
    const membership = createDashboardMembership(prisma, { authority: { teamId } })

    assert.equal(await membership.isTeamMember(userId, teamId), false)
  } finally {
    if (prior === undefined) delete process.env['UOA_DOMAIN']
    else process.env['UOA_DOMAIN'] = prior
  }
})
