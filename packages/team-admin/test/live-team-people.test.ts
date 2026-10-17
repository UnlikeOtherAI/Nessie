import assert from 'node:assert/strict'
import crypto from 'node:crypto'
import test from 'node:test'

import type { UoaSessionIdentity } from '@nessie/schemas'

import { listLiveTeamDirectoryWithNames, listLiveTeamPeopleWithNames } from '../src/live-team-people.js'
import { UoaRosterIdentityError } from '../src/uoa-org-roster.js'
import { UoaRosterUnavailableError, type UoaRosterDeps } from '../src/uoa-org-request.js'
import type { LiveTeamPeoplePrisma } from '../src/live-team-people.js'

const key = crypto.generateKeyPairSync('rsa', { modulusLength: 2048 }).privateKey
  .export({ format: 'pem', type: 'pkcs8' }).toString()
const identity: UoaSessionIdentity = {
  organizationId: 'uoa-org', subject: 'subject', teamId: 'active-team', tokenVersion: 3,
}
const settings = {
  UOA_DOMAIN: 'nessie.example.test',
  UOA_CONFIG_URL: 'https://nessie.example.test/config',
  UOA_JWKS_URL: 'https://nessie.example.test/.well-known/jwks.json',
  UOA_REDIRECT_URL: 'https://nessie.example.test/auth/callback',
  UOA_CONFIG_JWT_PRIVATE_KEY_B64: Buffer.from(key).toString('base64'),
  UOA_CONFIG_JWT_KID: 'test-key',
  UOA_CLIENT_SECRET: 'test-client-secret',
}

const withSettings = async (run: () => Promise<void>): Promise<void> => {
  const previous = Object.fromEntries(Object.keys(settings).map((name) => [name, process.env[name]]))
  Object.assign(process.env, settings)
  try {
    await run()
  } finally {
    for (const [name, value] of Object.entries(previous)) {
      if (value === undefined) delete process.env[name]
      else process.env[name] = value
    }
  }
}

const prisma = (subjects: string[] = ['active-subject'], bindings = {
  organizationExternalOrgId: 'uoa-org', teamExternalOrgId: 'uoa-org', teamExternalTeamId: 'requested-team',
}): LiveTeamPeoplePrisma => ({
  organization: { findUnique: async () => ({ externalOrgId: bindings.organizationExternalOrgId }) },
  productAccountLink: { findUnique: async () => ({
    activeOrgId: 'uoa-org', activeTeamId: 'active-team', status: 'linked',
    uoaSub: 'subject', uoaTokenVersion: 3,
  }) },
  team: { findFirst: async () => ({ externalOrgId: bindings.teamExternalOrgId,
    externalTeamId: bindings.teamExternalTeamId,
    project: { organization: { externalOrgId: bindings.organizationExternalOrgId } } }) },
  organizationPrincipal: { findMany: async () => subjects.map((uoaSub, index) => ({
    uoaSub, userId: `user-${index + 1}`,
  })) },
  teamMember: { findMany: async () => [] },
} as unknown as LiveTeamPeoplePrisma)

const response = (payload: unknown) => new Response(JSON.stringify(payload), { status: 200 })
const deps = (fetchImpl: UoaRosterDeps['fetchImpl']): UoaRosterDeps => ({
  fetchImpl,
  resolveHost: async () => ['8.8.8.8'],
})

test('exact team roster excludes returned inactive or status-less people and maps only stable local principals', async () => {
  await withSettings(async () => {
    const result = await listLiveTeamPeopleWithNames(prisma(['active-subject']), {
      organizationId: 'local-org', teamId: 'team', uoaIdentity: identity,
    }, deps(async () => response({ data: [
      { subject: 'active-subject', status: 'ACTIVE', role: 'admin', orgRole: 'owner', email: 'current@example.test',
        identity: { displayName: 'Current Name', avatarImageUrl: 'https://uoa.example.test/avatar.png' } },
      { subject: 'inactive-subject', status: 'DEACTIVATED', identity: { displayName: 'Old Name' } },
      { subject: 'unknown-status', identity: { displayName: 'Unknown' } },
    ] })))
    assert.deepEqual(result, [{ userId: 'user-1', displayName: 'Current Name', email: 'current@example.test',
      avatarImageUrl: 'https://uoa.example.test/avatar.png',
      orgRole: 'owner', teamRole: 'admin' }])
  })
})

test('the full exact-team directory retains active UOA subjects without local principal rows', async () => {
  await withSettings(async () => {
    const db = prisma(['linked-subject'])
    const result = await listLiveTeamDirectoryWithNames(db, {
      organizationId: 'local-org', teamId: 'team', uoaIdentity: identity,
    }, deps(async () => response({ data: [
      { subject: 'linked-subject', status: 'ACTIVE', displayName: 'Linked Person', role: 'member',
        orgRole: 'owner' },
      { subject: 'unmaterialized-subject', status: 'ACTIVE', displayName: 'UOA Only', role: 'admin',
        orgRole: 'member', email: 'private@example.test' },
      { subject: 'inactive-subject', status: 'DEACTIVATED', displayName: 'Inactive' },
    ] })))
    assert.deepEqual(result, [
      { userId: 'user-1', uoaSub: 'linked-subject', displayName: 'Linked Person', email: null,
        avatarImageUrl: null, orgRole: 'owner', teamRole: 'member' },
      { userId: null, uoaSub: 'unmaterialized-subject', displayName: 'UOA Only',
        email: 'private@example.test', avatarImageUrl: null, orgRole: 'member', teamRole: 'admin' },
    ])
  })
})

test('exact team roster follows every page and retains the assertion active team for UOA to authorize the target', async () => {
  await withSettings(async () => {
    const cursors: Array<string | null> = []
    const result = await listLiveTeamPeopleWithNames(prisma(['first', 'second']), {
      organizationId: 'local-org', teamId: 'team', userId: 'reader',
      allowStoredIdentity: true,
    }, deps(async (input) => {
      const cursor = new URL(String(input)).searchParams.get('cursor')
      cursors.push(cursor)
      return response(cursor
        ? { data: [{ subject: 'second', status: 'ACTIVE', displayName: 'Second', role: 'member', orgRole: 'member', email: 'second@example.test' }] }
        : { data: [{ subject: 'first', status: 'ACTIVE', displayName: 'First', role: 'admin', orgRole: 'owner', email: 'first@example.test' }],
          meta: { hasMore: true, nextCursor: 'next' } })
    }))
    assert.deepEqual(cursors, [null, 'next'])
    assert.deepEqual(result, [
      { userId: 'user-1', displayName: 'First', email: 'first@example.test', avatarImageUrl: null, orgRole: 'owner', teamRole: 'admin' },
      { userId: 'user-2', displayName: 'Second', email: 'second@example.test', avatarImageUrl: null, orgRole: 'member', teamRole: 'member' },
    ])
  })
})

test('a bound roster never treats a bare local user ID as permission to load its stored identity', async () => {
  await withSettings(async () => {
    let requests = 0
    await assert.rejects(listLiveTeamPeopleWithNames(prisma(), {
      organizationId: 'local-org', teamId: 'team', userId: 'reader',
    }, deps(async () => {
      requests += 1
      return response({ data: [] })
    })), UoaRosterIdentityError)
    assert.equal(requests, 0)
  })
})

test('explicit stored identity reads a bound roster and fails after revocation', async () => {
  await withSettings(async () => {
    let requests = 0
    const rosterDeps = deps(async () => {
      requests += 1
      return response({ data: [{ subject: 'active-subject', status: 'ACTIVE', displayName: 'Current' }] })
    })
    const db = prisma(['active-subject'])
    const allowed = await listLiveTeamPeopleWithNames(db, {
      allowStoredIdentity: true, organizationId: 'local-org', teamId: 'team', userId: 'reader',
    }, rosterDeps)
    assert.equal(allowed[0]?.displayName, 'Current')
    assert.equal(requests, 1)

    db.productAccountLink.findUnique = async () => ({
      activeOrgId: 'uoa-org', activeTeamId: 'active-team', status: 'revoked',
      uoaSub: 'subject', uoaTokenVersion: 3,
    })
    await assert.rejects(listLiveTeamPeopleWithNames(db, {
      allowStoredIdentity: true, organizationId: 'local-org', teamId: 'team', userId: 'reader',
    }, rosterDeps), UoaRosterIdentityError)
    assert.equal(requests, 1, 'revoked stored links must not reach the upstream roster')
  })
})

test('a repeated cursor or an upstream outage rejects the roster instead of returning a partial audience', async () => {
  await withSettings(async () => {
    let calls = 0
    await assert.rejects(listLiveTeamPeopleWithNames(prisma(), {
      organizationId: 'local-org', teamId: 'team', uoaIdentity: identity,
    }, deps(async () => {
      calls += 1
      return response({ data: [{ subject: 'active-subject', status: 'ACTIVE' }],
        meta: { hasMore: true, nextCursor: 'same' } })
    })), UoaRosterUnavailableError)
    assert.equal(calls, 2)

    await assert.rejects(listLiveTeamPeopleWithNames(prisma(), {
      organizationId: 'local-org', teamId: 'team', uoaIdentity: identity,
    }, deps(async () => { throw new Error('transport failure') })), UoaRosterUnavailableError)
  })
})

test('malformed mixed local and UOA bindings fail closed before local profile reads or upstream requests', async () => {
  for (const bindings of [
    { organizationExternalOrgId: null, teamExternalOrgId: null, teamExternalTeamId: 'legacy-team' },
    { organizationExternalOrgId: null, teamExternalOrgId: 'uoa-org', teamExternalTeamId: 'uoa-team' },
    { organizationExternalOrgId: 'uoa-org', teamExternalOrgId: null, teamExternalTeamId: null },
    { organizationExternalOrgId: 'uoa-org', teamExternalOrgId: 'other-org', teamExternalTeamId: 'uoa-team' },
  ]) {
    let localReads = 0
    let requests = 0
    const db = prisma([], bindings)
    db.teamMember.findMany = async () => { localReads += 1; return [] }
    await assert.rejects(listLiveTeamPeopleWithNames(db, {
      organizationId: 'local-org', teamId: 'team', uoaIdentity: identity,
    }, deps(async () => { requests += 1; return response({ data: [] }) })))
    assert.equal(localReads, 0)
    assert.equal(requests, 0)
  }
})

test('a configured UOA deployment cannot fall back to local team profiles', async () => {
  const db = prisma([], {
    organizationExternalOrgId: null, teamExternalOrgId: null, teamExternalTeamId: null,
  })
  let localReads = 0
  db.teamMember.findMany = async () => { localReads += 1; return [] }
  await assert.rejects(listLiveTeamPeopleWithNames(db, {
    organizationId: 'local-org', teamId: 'team',
  }, { uoaConfigured: true }), UoaRosterIdentityError)
  assert.equal(localReads, 0)
})

test('an unbound local install keeps its local team roster path without a user identity', async () => {
  const db = prisma([], {
    organizationExternalOrgId: null, teamExternalOrgId: null, teamExternalTeamId: null,
  })
  db.teamMember.findMany = async () => [{
    role: 'member',
    user: {
      id: 'local-person', displayName: 'Local Person', email: 'local@example.test', avatarUrl: null,
      avatarAttachmentId: null, organizationMembers: [{ role: 'member' }],
    },
  }]
  const people = await listLiveTeamPeopleWithNames(db, {
    organizationId: 'local-org', teamId: 'team',
  }, { uoaConfigured: false })
  assert.deepEqual(people.map(({ userId, displayName }) => ({ userId, displayName })), [
    { userId: 'local-person', displayName: 'Local Person' },
  ])
})
