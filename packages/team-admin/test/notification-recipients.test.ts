import assert from 'node:assert/strict'
import test from 'node:test'

import type { TeamMemberRecord } from '@nessie/schemas'
import { UoaRosterIdentityError, UoaRosterUnavailableError } from '../src/uoa-org-roster.js'
import { listDomainBackendTeamPeople } from '../src/domain-backend-team-people.js'
import {
  listDomainBackendOrganizationPeopleWithNames,
  listNotificationOrganizationAdmins,
  listNotificationTeamPeople,
  resolveDomainBackendOrganizationName,
  type NotificationRecipientsPrisma,
} from '../src/notification-recipients.js'

const page = (items: TeamMemberRecord[], hasMore = false, nextCursor: string | null = null) => ({
  items, meta: { hasMore, nextCursor },
})

const prisma = (input: {
  externalOrgId: string | null
  organizationName?: string | null
  team?: { externalOrgId: string | null; externalTeamId: string | null } | null
  principals?: Array<{ userId: string; uoaSub: string }>
  localAdmins?: string[]
  localTeamMembers?: string[]
}): NotificationRecipientsPrisma & { reads: { localOrg: number; localTeam: number; principals: number } } => {
  const reads = { localOrg: 0, localTeam: 0, principals: 0 }
  return {
    organization: { findUnique: async () => ({ externalOrgId: input.externalOrgId,
      name: input.organizationName ?? null }) },
    team: { findFirst: async () => input.team ?? null },
    organizationMember: { findMany: async () => {
      reads.localOrg += 1
      return (input.localAdmins ?? []).map((userId) => ({ userId, user: { displayName: 'Local owner' } }))
    } },
    teamMember: { findMany: async () => {
      reads.localTeam += 1
      return (input.localTeamMembers ?? []).map((userId) => ({
        role: 'member', userId, user: { email: `${userId}@local.test`, organizationMembers: [{ role: 'member' }] },
      }))
    } },
    organizationPrincipal: { findMany: async () => {
      reads.principals += 1
      return input.principals ?? []
    } },
    reads,
  } as unknown as NotificationRecipientsPrisma & { reads: typeof reads }
}

test('bound notification recipients use complete live org roles intersected with the exact active team', async () => {
  const db = prisma({ externalOrgId: 'uoa-org',
    team: { externalOrgId: 'uoa-org', externalTeamId: 'uoa-team' },
    principals: [
      { userId: 'local-owner', uoaSub: 'owner-sub' },
      { userId: 'local-admin', uoaSub: 'admin-sub' },
      { userId: 'local-inactive', uoaSub: 'inactive-sub' },
    ],
  })
  const result = await listNotificationOrganizationAdmins(db, {
    organizationId: 'local-org', teamId: 'local-team',
  }, {
    readOrganization: async (_org, cursor) => cursor
      ? page([{ uoaSub: 'inactive-sub', orgRole: 'admin', status: 'DEACTIVATED' },
        { uoaSub: 'member-sub', orgRole: 'member', status: 'ACTIVE' }])
      : page([{ uoaSub: 'owner-sub', orgRole: 'owner', status: 'ACTIVE' },
        { uoaSub: 'admin-sub', orgRole: 'admin', status: 'ACTIVE' }], true, 'next'),
    readTeam: async (team) => {
      assert.deepEqual(team, { externalOrgId: 'uoa-org', externalTeamId: 'uoa-team' })
      return page([{ uoaSub: 'owner-sub', status: 'ACTIVE' },
        { uoaSub: 'inactive-sub', status: 'DEACTIVATED' }])
    },
  })
  assert.deepEqual(result, ['local-owner'])
  assert.equal(db.reads.localOrg, 0)
  assert.equal(db.reads.localTeam, 0)
  assert.equal(db.reads.principals, 1)
})

test('unbound local organization alerts preserve local roles and intersect its local team', async () => {
  const db = prisma({ externalOrgId: null, team: { externalOrgId: null, externalTeamId: null },
    localAdmins: ['owner', 'admin'], localTeamMembers: ['admin'] })
  assert.deepEqual(await listNotificationOrganizationAdmins(db, {
    organizationId: 'local-org', teamId: 'local-team',
  }, { uoaConfigured: false }), ['admin'])
  assert.equal(db.reads.localOrg, 1)
  assert.equal(db.reads.localTeam, 1)
  assert.equal(db.reads.principals, 0)
})

test('team-owned notifications use only active upstream subjects with existing local principals', async () => {
  const db = prisma({ externalOrgId: 'uoa-org',
    team: { externalOrgId: 'uoa-org', externalTeamId: 'uoa-team' },
    principals: [{ userId: 'local-user', uoaSub: 'active' }],
  })
  assert.deepEqual(await listNotificationTeamPeople(db, {
    organizationId: 'local-org', teamId: 'local-team',
  }, { uoaConfigured: true, readTeam: async () => page([
    { uoaSub: 'active', status: 'ACTIVE' },
    { uoaSub: 'inactive', status: 'DEACTIVATED' },
    { uoaSub: 'unknown', status: undefined },
  ]) }), ['local-user'])
  assert.equal(db.reads.localTeam, 0)
})

test('exact-team email projection uses live UOA addresses and stable local principals', async () => {
  const db = prisma({ externalOrgId: 'uoa-org',
    team: { externalOrgId: 'uoa-org', externalTeamId: 'uoa-team' },
    principals: [
      { userId: 'local-user', uoaSub: 'active' },
      { userId: 'other-team-user', uoaSub: 'other-team' },
    ],
  })
  const people = await listDomainBackendTeamPeople(db, {
    organizationId: 'local-org', teamId: 'local-team',
  }, { uoaConfigured: true, readTeam: async (team) => {
    assert.deepEqual(team, { externalOrgId: 'uoa-org', externalTeamId: 'uoa-team' })
    return page([
      { uoaSub: 'active', email: 'live@example.test', orgRole: 'owner', teamRole: 'editor', status: 'ACTIVE' },
      { uoaSub: 'inactive', email: 'inactive@example.test', status: 'DEACTIVATED' },
    ])
  } })
  assert.deepEqual(people, [{
    userId: 'local-user', email: 'live@example.test', orgRole: 'owner', teamRole: 'editor',
  }])
  assert.equal(db.reads.localTeam, 0)
  assert.equal(db.reads.principals, 1)
})

test('local exact-team email projection requires the local team and active organization link', async () => {
  const db = prisma({ externalOrgId: null,
    team: { externalOrgId: null, externalTeamId: null },
    localTeamMembers: ['local-user'],
  })
  assert.deepEqual(await listDomainBackendTeamPeople(db, {
    organizationId: 'local-org', teamId: 'local-team',
  }, { uoaConfigured: false }), [
    { userId: 'local-user', email: 'local-user@local.test', orgRole: 'member', teamRole: 'member' },
  ])
  assert.equal(db.reads.localTeam, 1)
})

test('exact-team backend profile reads propagate outages and reject incomplete rosters', async () => {
  const db = prisma({ externalOrgId: 'uoa-org',
    team: { externalOrgId: 'uoa-org', externalTeamId: 'uoa-team' },
  })
  await assert.rejects(listDomainBackendTeamPeople(db, {
    organizationId: 'local-org', teamId: 'local-team',
  }, { readTeam: async () => { throw new UoaRosterUnavailableError('offline') } }),
  UoaRosterUnavailableError)

  await assert.rejects(listDomainBackendTeamPeople(db, {
    organizationId: 'local-org', teamId: 'local-team',
  }, { readTeam: async (_team, cursor) => cursor
    ? page([], true, 'repeated')
    : page([], true, 'repeated') }), UoaRosterUnavailableError)
  assert.equal(db.reads.localTeam, 0)
})

test('backend roster outage or malformed bindings fail closed without local fallback', async () => {
  const bound = prisma({ externalOrgId: 'uoa-org' })
  await assert.rejects(listNotificationOrganizationAdmins(bound, { organizationId: 'local-org' }, {
    readOrganization: async () => { throw new UoaRosterUnavailableError('offline') },
  }), UoaRosterUnavailableError)
  assert.equal(bound.reads.localOrg, 0)

  for (const team of [
    { externalOrgId: null, externalTeamId: 'legacy-team' },
    { externalOrgId: 'other-org', externalTeamId: 'other-team' },
    { externalOrgId: 'uoa-org', externalTeamId: null },
  ]) {
    await assert.rejects(listNotificationOrganizationAdmins(prisma({ externalOrgId: 'uoa-org', team }), {
      organizationId: 'local-org', teamId: 'local-team',
    }, { readOrganization: async () => page([]) }), UoaRosterIdentityError)
  }

  await assert.rejects(listNotificationOrganizationAdmins(prisma({ externalOrgId: null,
    team: { externalOrgId: 'uoa-org', externalTeamId: 'team' }, localAdmins: ['local'] }), {
    organizationId: 'local-org', teamId: 'local-team',
  }), UoaRosterIdentityError)

  const localModeOnUoaHost = prisma({ externalOrgId: null,
    team: { externalOrgId: null, externalTeamId: null }, localAdmins: ['local'] })
  await assert.rejects(listNotificationOrganizationAdmins(localModeOnUoaHost, {
    organizationId: 'local-org', teamId: 'local-team',
  }, { uoaConfigured: true }), UoaRosterIdentityError)
  assert.equal(localModeOnUoaHost.reads.localOrg, 0)
})

test('incomplete backend pagination rejects rather than treating a partial roster as authoritative', async () => {
  await assert.rejects(listNotificationOrganizationAdmins(prisma({ externalOrgId: 'uoa-org' }), {
    organizationId: 'local-org',
  }, { readOrganization: async () => page([], true, 'repeat') }), UoaRosterUnavailableError)
})

test('cross-organization staff profile reads use active UOA names and existing principals', async () => {
  const db = prisma({ externalOrgId: 'uoa-org', principals: [
    { userId: 'staff-owner', uoaSub: 'owner-sub' },
    { userId: 'staff-inactive', uoaSub: 'inactive-sub' },
    { userId: 'not-requested', uoaSub: 'other-sub' },
  ] })
  const people = await listDomainBackendOrganizationPeopleWithNames(db, {
    organizationId: 'local-org', userIds: ['staff-owner', 'staff-inactive'],
  }, {
    readOrganization: async (orgId) => {
      assert.equal(orgId, 'uoa-org')
      return page([
        { uoaSub: 'owner-sub', status: 'ACTIVE', displayName: 'Current owner', orgRole: 'owner' },
        { uoaSub: 'inactive-sub', status: 'DEACTIVATED', displayName: 'Old name', orgRole: 'member' },
        { uoaSub: 'other-sub', status: 'ACTIVE', displayName: 'Unrequested', orgRole: 'member' },
      ])
    },
  })
  assert.deepEqual(people, [{ userId: 'staff-owner', displayName: 'Current owner', orgRole: 'owner' }])
  assert.equal(db.reads.localOrg, 0)
})

test('cross-organization staff profile reads keep local profiles only in a no-UOA install', async () => {
  const db = prisma({ externalOrgId: null, localAdmins: ['staff-owner'] })
  assert.deepEqual(await listDomainBackendOrganizationPeopleWithNames(db, {
    organizationId: 'local-org', userIds: ['staff-owner'],
  }, { uoaConfigured: false }), [
    { userId: 'staff-owner', displayName: 'Local owner', orgRole: null },
  ])
  await assert.rejects(listDomainBackendOrganizationPeopleWithNames(db, {
    organizationId: 'local-org', userIds: ['staff-owner'],
  }, { uoaConfigured: true }), UoaRosterIdentityError)
})

test('backend organization labels come from UOA while local labels require genuine local mode', async () => {
  const bound = prisma({ externalOrgId: 'uoa-org' })
  const liveName = await resolveDomainBackendOrganizationName(bound, { organizationId: 'local-org' }, {
    readOrganizationName: async (externalOrgId) => {
      assert.equal(externalOrgId, 'uoa-org')
      return 'Current UOA organization'
    },
  })
  assert.equal(liveName, 'Current UOA organization')

  const local = prisma({ externalOrgId: null, organizationName: 'Local organization' })
  assert.equal(await resolveDomainBackendOrganizationName(local, { organizationId: 'local-org' }, {
    uoaConfigured: false,
  }), 'Local organization')
  await assert.rejects(resolveDomainBackendOrganizationName(local, { organizationId: 'local-org' }, {
    uoaConfigured: true,
  }), UoaRosterIdentityError)
})
