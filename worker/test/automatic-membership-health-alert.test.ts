import assert from 'node:assert/strict'
import test from 'node:test'

import type { PrismaClient } from '@prisma/client'

import { alertAutomaticMembershipHealth } from '../src/control/automatic-membership/health-alert.js'

test('a rejected automatic-membership grant creates one unread alert per live repairer', async () => {
  let recorded: { data: unknown[]; skipDuplicates: boolean } | null = null
  const prisma = {
    organization: { findUnique: async () => ({ externalOrgId: null }) },
    team: { findFirst: async () => ({ externalOrgId: null, externalTeamId: null }) },
    organizationMember: {
      findMany: async () => [{ userId: 'owner-1' }, { userId: 'admin-1' }],
    },
    teamMember: { findMany: async () => [{ userId: 'owner-1' }, { userId: 'admin-1' }] },
    userAlert: {
      createMany: async (input: { data: unknown[]; skipDuplicates: boolean }) => {
        recorded = input
        return { count: 2 }
      },
    },
  } as unknown as PrismaClient

  const created = await alertAutomaticMembershipHealth(prisma, {
    healthRevision: 7,
    organizationId: 'organization-1',
    reason: 'The authorizing administrator no longer has access.',
    ruleId: 'rule-1',
    teamId: 'team-1',
  }, { uoaConfigured: false })

  assert.equal(created, 2)
  assert.ok(recorded)
  assert.equal(recorded.skipDuplicates, true)
  assert.deepEqual(recorded.data, [
    {
      automaticMembershipRuleId: 'rule-1',
      eventKey: 'automatic-membership:rule:rule-1:7',
      kind: 'automatic_membership_health',
      metadata: { reason: 'The authorizing administrator no longer has access.' },
      organizationId: 'organization-1',
      userId: 'owner-1',
    },
    {
      automaticMembershipRuleId: 'rule-1',
      eventKey: 'automatic-membership:rule:rule-1:7',
      kind: 'automatic_membership_health',
      metadata: { reason: 'The authorizing administrator no longer has access.' },
      organizationId: 'organization-1',
      userId: 'admin-1',
    },
  ])
})

test('a bound UOA outage propagates instead of falling back to copied local admins', async () => {
  let localMembershipRead = false
  const prisma = {
    organization: { findUnique: async () => ({ externalOrgId: 'uoa-org-1' }) },
    team: { findFirst: async () => ({ externalOrgId: 'uoa-org-1', externalTeamId: 'uoa-team-1' }) },
    organizationMember: { findMany: async () => { localMembershipRead = true; return [{ userId: 'stale-admin' }] } },
    organizationPrincipal: { findMany: async () => [] },
    userAlert: { createMany: async () => ({ count: 0 }) },
  } as unknown as PrismaClient

  await assert.rejects(() => alertAutomaticMembershipHealth(prisma, {
    healthRevision: 8,
    organizationId: 'organization-1',
    reason: 'The authorizing administrator no longer has access.',
    ruleId: 'rule-1',
    teamId: 'team-1',
  }, {
    readOrganization: async () => { throw new Error('UOA unavailable') },
    readTeam: async () => ({ items: [], meta: { hasMore: false } }),
    uoaConfigured: true,
  }), /UOA unavailable/)
  assert.equal(localMembershipRead, false)
})

test('bound automatic-membership repair alerts reach only active org admins in the rule team', async () => {
  let recorded: Array<{ userId: string }> = []
  const prisma = {
    organization: { findUnique: async () => ({ externalOrgId: 'uoa-org-1' }) },
    team: { findFirst: async () => ({ externalOrgId: 'uoa-org-1', externalTeamId: 'uoa-team-1' }) },
    organizationPrincipal: { findMany: async () => [
      { userId: 'admin-in-team', uoaSub: 'subject-in-team' },
      { userId: 'admin-elsewhere', uoaSub: 'subject-elsewhere' },
    ] },
    userAlert: { createMany: async ({ data }: { data: Array<{ userId: string }> }) => {
      recorded = data
      return { count: data.length }
    } },
  } as unknown as PrismaClient

  const created = await alertAutomaticMembershipHealth(prisma, {
    healthRevision: 9,
    organizationId: 'organization-1',
    reason: 'The authorizing administrator no longer has access.',
    ruleId: 'rule-1',
    teamId: 'team-1',
  }, {
    uoaConfigured: true,
    readOrganization: async () => ({ items: [
      { uoaSub: 'subject-in-team', orgRole: 'admin', status: 'ACTIVE' },
      { uoaSub: 'subject-elsewhere', orgRole: 'owner', status: 'ACTIVE' },
    ], meta: { hasMore: false } }),
    readTeam: async (team) => {
      assert.equal(team.externalOrgId, 'uoa-org-1')
      assert.equal(team.externalTeamId, 'uoa-team-1')
      return { items: [
        { uoaSub: 'subject-in-team', teamRole: 'admin', status: 'ACTIVE' },
      ], meta: { hasMore: false } }
    },
  })

  assert.equal(created, 1)
  assert.deepEqual(recorded, [{
    automaticMembershipRuleId: 'rule-1',
    eventKey: 'automatic-membership:rule:rule-1:9',
    kind: 'automatic_membership_health',
    metadata: { reason: 'The authorizing administrator no longer has access.' },
    organizationId: 'organization-1',
    userId: 'admin-in-team',
  }])
})
