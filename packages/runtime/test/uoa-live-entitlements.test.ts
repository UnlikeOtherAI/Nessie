import assert from 'node:assert/strict'
import crypto from 'node:crypto'
import test from 'node:test'

import {
  prepareUoaEntitlementRead, PreparedUoaReadExpired,
  hasLiveTeamEntitlement,
  resolveLiveEntitlementDecision,
  resolveLiveEntitlements,
  resolveStoredUoaSessionIdentity,
  UoaEntitlementAuthorizationError,
  type UoaLiveEntitlementsPrisma,
} from '../src/uoa-live-entitlements.js'

const pair = crypto.generateKeyPairSync('rsa', { modulusLength: 2048 })
const privateKeyPem = pair.privateKey.export({ format: 'pem', type: 'pkcs1' }).toString()

const settings = {
  authBaseUrl: 'https://uoa.example.test',
  clientSecret: 'secret',
  configUrl: 'https://nessie.example.test/config',
  kid: 'kid-1',
  privateKeyPem,
  sourceDomain: 'nessie.example.test',
}

const identity = {
  organizationId: 'uoa-org',
  subject: 'subject-1',
  teamId: 'uoa-team-a',
  tokenVersion: 4,
}

const prisma = (input: {
  externalOrgId?: string | null
  link?: Record<string, unknown> | null
  missingOrganization?: boolean
  teamIds?: string[]
} = {}): UoaLiveEntitlementsPrisma => ({
  organization: { findUnique: async () => input.missingOrganization
    ? null
    : ({ externalOrgId: input.externalOrgId === undefined ? 'uoa-org' : input.externalOrgId }) },
  organizationMember: { findFirst: async () => ({ id: 'member-1' }) },
  productAccountLink: { findUnique: async (query: { select?: Record<string, boolean> }) => {
    const link: Record<string, unknown> = input.link ?? {
      activeOrgId: 'uoa-org',
      activeTeamId: 'uoa-team-a',
      status: 'linked',
      uoaSub: 'subject-1',
      uoaTokenVersion: 4,
    }
    return query.select
      ? Object.fromEntries(Object.keys(query.select).map((key) => [key, link[key]]))
      : link
  } },
  team: { findMany: async (query: { where?: { externalTeamId?: { in?: string[] } } }) =>
    query.where?.externalTeamId?.in?.length === 0
      ? [] : (input.teamIds ?? ['team-a']).map((id) => ({ id })) },
} as unknown as UoaLiveEntitlementsPrisma)

const response = (org: Record<string, unknown>) => async () => new Response(JSON.stringify({
  org,
  team_directory: [{ team_id: 'directory-only' }],
}), { status: 200 })

const deps = (fetchImpl: typeof fetch) => ({
  fetchImpl: fetchImpl as never,
  resolveHost: async () => ['8.8.8.8'] as never,
  settings,
})

test('maps only active /org/me teams to existing local references without writes', async () => {
  const resolved = await resolveLiveEntitlements(prisma(), {
    organizationId: 'local-org', uoaIdentity: identity, userId: 'user-1',
  }, deps(response({ org_id: 'uoa-org', org_role: 'member', teams: ['uoa-team-a'],
    team_roles: { 'uoa-team-a': 'admin' } })))

  assert.deepEqual(resolved, {
    kind: 'uoa', organizationId: 'local-org', organizationRole: 'member',
    teamIds: ['team-a'], teamRoles: { 'uoa-team-a': 'admin' }, userId: 'user-1',
  })
})

test('wrong UOA organization and absent local binding fail closed', async () => {
  const wrongOrg = await resolveLiveEntitlements(prisma(), {
    organizationId: 'local-org', uoaIdentity: identity, userId: 'user-1',
  }, deps(response({ org_id: 'other-org', org_role: 'owner', teams: ['uoa-team-a'] })))
  const absent = await resolveLiveEntitlements(prisma({ missingOrganization: true }), {
    organizationId: 'missing-org', uoaIdentity: identity, userId: 'user-1',
  }, deps(response({ org_id: 'uoa-org', org_role: 'owner', teams: ['uoa-team-a'] })))

  assert.deepEqual(wrongOrg, { kind: 'denied' })
  assert.deepEqual(absent, { kind: 'denied' })
})

test('a supplied mismatched session cannot fall back to a stored background identity', async () => {
  let calls = 0
  const resolved = await resolveLiveEntitlements(prisma(), {
    allowStoredIdentity: true,
    organizationId: 'local-org',
    uoaIdentity: { ...identity, subject: 'wrong-subject' },
    userId: 'user-1',
  }, deps(async () => {
    calls += 1
    return new Response('{}', { status: 200 })
  }))

  assert.deepEqual(resolved, { kind: 'denied' })
  assert.equal(calls, 0)
})

test('an intentional background recheck uses its exact stable link and fresh response', async () => {
  const resolved = await resolveLiveEntitlements(prisma(), {
    allowStoredIdentity: true, organizationId: 'local-org', userId: 'user-1',
  }, deps(response({ org_id: 'uoa-org', org_role: 'member', teams: ['uoa-team-a'] })))

  assert.equal(resolved.kind, 'uoa')
  assert.deepEqual(resolved.kind === 'uoa' ? resolved.teamIds : [], ['team-a'])
})

test('a stored background identity preserves its actual active team for UOA to authorize a requested team', async () => {
  assert.deepEqual(await resolveStoredUoaSessionIdentity(prisma(), {
    organizationId: 'local-org', userId: 'user-1',
  }), identity)
  assert.equal(await resolveStoredUoaSessionIdentity(prisma({ link: { status: 'revoked' } }), {
    organizationId: 'local-org', userId: 'user-1',
  }), null)
})

test('an unbound organization is local only when the deployment has no UOA mode', async () => {
  const local = await resolveLiveEntitlements(prisma({ externalOrgId: null }), {
    organizationId: 'local-org', userId: 'user-1',
  }, { settings: null, uoaConfigured: false })
  const partialUoa = await resolveLiveEntitlements(prisma({ externalOrgId: null }), {
    organizationId: 'local-org', userId: 'user-1',
  }, { settings: null, uoaConfigured: true })

  assert.deepEqual(local, { kind: 'local', organizationId: 'local-org', userId: 'user-1' })
  assert.deepEqual(partialUoa, { kind: 'denied' })
})

test('team entitlement follows the exact live UOA binding and local team membership', async () => {
  const bound = prisma({ teamIds: ['team-a'] }) as ReturnType<typeof prisma> & {
    team: { findFirst: () => Promise<{ id: string; externalOrgId: string; externalTeamId: string;
      project: { organization: { externalOrgId: string } } }> }
    teamMember: { findUnique: () => Promise<null> }
  }
  bound.team.findFirst = async () => ({ id: 'team-a', externalOrgId: 'uoa-org', externalTeamId: 'uoa-team-a',
    project: { organization: { externalOrgId: 'uoa-org' } } })
  bound.teamMember = { findUnique: async () => null }
  assert.equal(await hasLiveTeamEntitlement(bound, {
    organizationId: 'local-org', teamId: 'team-a', userId: 'user-1', uoaIdentity: identity,
  }, deps(response({ org_id: 'uoa-org', org_role: 'member', teams: ['uoa-team-a'] }))), true)
  assert.equal(await hasLiveTeamEntitlement(bound, {
    organizationId: 'local-org', teamId: 'team-a', userId: 'user-1', uoaIdentity: identity,
  }, deps(response({ org_id: 'uoa-org', org_role: 'owner', teams: [] }))), false,
  'an organization-wide local flag cannot add a team absent from UOA')

  const local = prisma({ externalOrgId: null }) as ReturnType<typeof prisma> & {
    team: { findFirst: () => Promise<{ id: string; externalOrgId: null; externalTeamId: null;
      project: { organization: { externalOrgId: null } } }> }
    teamMember: { findUnique: () => Promise<{ userId: string } | null> }
  }
  local.team.findFirst = async () => ({ id: 'team-a', externalOrgId: null, externalTeamId: null,
    project: { organization: { externalOrgId: null } } })
  local.teamMember = { findUnique: async () => ({ userId: 'user-1' }) }
  assert.equal(await hasLiveTeamEntitlement(local, {
    organizationId: 'local-org', teamId: 'team-a', userId: 'user-1',
  }, { settings: null, uoaConfigured: false }), true)

  const mixed = prisma({ externalOrgId: null }) as ReturnType<typeof prisma> & {
    team: { findFirst: () => Promise<{ id: string; externalOrgId: null; externalTeamId: string;
      project: { organization: { externalOrgId: null } } }> }
    teamMember: { findUnique: () => Promise<{ userId: string } | null> }
  }
  mixed.team.findFirst = async () => ({ id: 'team-a', externalOrgId: null, externalTeamId: 'legacy-uoa-team',
    project: { organization: { externalOrgId: null } } })
  mixed.teamMember = { findUnique: async () => ({ userId: 'user-1' }) }
  assert.equal(await hasLiveTeamEntitlement(mixed, {
    organizationId: 'local-org', teamId: 'team-a', userId: 'user-1',
  }, { settings: null, uoaConfigured: false }), false,
  'an externally bound team cannot enter the local-membership decision under an unbound organization')
})

test('device disclosure keeps UOA unavailability distinct from an authoritative denial', async () => {
  const unavailable = await resolveLiveEntitlementDecision(prisma(), {
    organizationId: 'local-org', uoaIdentity: identity, userId: 'user-1',
  }, deps(async () => new Response('temporarily unavailable', { status: 503 })))
  const denied = await resolveLiveEntitlementDecision(prisma(), {
    organizationId: 'local-org', uoaIdentity: identity, userId: 'user-1',
  }, deps(async () => new Response('no', { status: 403 })))

  assert.deepEqual(unavailable, { status: 'unavailable' })
  assert.deepEqual(denied, { status: 'denied' })

  await assert.rejects(prepareUoaEntitlementRead(prisma(), {
    organizationId: 'local-org', uoaIdentity: identity, userId: 'user-1',
  }, deps(async () => new Response('temporarily unavailable', { status: 503 }))), error =>
    error instanceof UoaEntitlementAuthorizationError && error.kind === 'unavailable')
  await assert.rejects(prepareUoaEntitlementRead(prisma(), {
    organizationId: 'local-org', uoaIdentity: identity, userId: 'user-1',
  }, deps(async () => new Response('no', { status: 403 }))), error =>
    error instanceof UoaEntitlementAuthorizationError && error.kind === 'denied')
})

test('prepared canonical reads bind subject, org, team and epoch and remap local references without HTTP', async () => {
  let calls = 0
  const transport = deps(async () => {
    calls += 1
    return response({ org_id: 'uoa-org', org_role: 'member', teams: ['uoa-team-a'] })()
  })
  const input = { organizationId: 'local-org', userId: 'user-1', uoaIdentity: identity }
  const receipt = await prepareUoaEntitlementRead(prisma(), input, transport)
  const consume = { ...transport, preparedUoaRead: receipt }
  await assert.rejects(prepareUoaEntitlementRead(prisma(), input, consume), /CANNOT_BE_RENEWED/)
  await assert.rejects(prepareUoaEntitlementRead(prisma(), input, Object.create(consume)), /CANNOT_BE_RENEWED/)
  assert.equal((await resolveLiveEntitlements(prisma({ teamIds: ['remapped-team'] }), input, consume)).kind, 'uoa')
  for (const changed of [
    { ...input, organizationId: 'other-local-org' }, { ...input, userId: 'other-user' },
    ...[{ subject: 'other-subject' }, { organizationId: 'other-org' }, { teamId: 'other-team' }, { tokenVersion: 5 }]
      .map(change => ({ ...input, uoaIdentity: { ...identity, ...change } })),
  ]) assert.equal((await resolveLiveEntitlements(prisma(), changed, consume)).kind, 'denied')
  assert.equal((await resolveLiveEntitlements(prisma({ externalOrgId: 'rebound-org' }), input, consume)).kind, 'denied')
  assert.equal((await resolveLiveEntitlements(prisma({ externalOrgId: null }), input,
    { ...consume, uoaConfigured: false })).kind, 'denied')
  assert.equal((await resolveLiveEntitlements(prisma({ link: { status: 'revoked' } }), input, consume)).kind, 'denied')
  assert.equal((await resolveLiveEntitlements(prisma(), input, { ...transport,
    preparedUoaRead: JSON.parse(JSON.stringify(receipt)) })).kind, 'denied')
  assert.equal((await resolveLiveEntitlements(prisma({ link: { status: 'linked', uoaSub: 'subject-1',
    uoaTokenVersion: 4, activeOrgId: 'other-last-seen-org', activeTeamId: 'other-last-seen-team' } }), input, consume)).kind, 'uoa')
  assert.equal((await resolveLiveEntitlements(prisma({ link: { status: 'pending', uoaSub: 'subject-1',
    uoaTokenVersion: 4 } }), input, consume)).kind, 'denied')
  assert.equal((await resolveLiveEntitlements(prisma({ link: { status: 'linked', uoaSub: 'other-subject',
    uoaTokenVersion: 4 } }), input, consume)).kind, 'denied')
  assert.equal((await resolveLiveEntitlements(prisma({ link: { status: 'linked', uoaSub: 'subject-1',
    uoaTokenVersion: 5 } }), input, consume)).kind, 'denied')
  assert.equal((await resolveLiveEntitlements(prisma(), { ...input, userId: 'other-user' },
    Object.create(consume))).kind, 'denied')
  assert.equal(calls, 1)
})

test('a delayed lock consumes no expired prepared allow and never falls back to network', async t => {
  let calls = 0
  const transport = deps(async () => {
    calls += 1
    return response({ org_id: 'uoa-org', org_role: 'member', teams: ['uoa-team-a'] })()
  })
  const input = { organizationId: 'local-org', userId: 'user-1', uoaIdentity: identity }
  const receipt = await prepareUoaEntitlementRead(prisma(), input, transport)
  t.mock.timers.enable({ apis: ['Date'], now: Date.now() })
  t.mock.timers.tick(1_001)
  await assert.rejects(resolveLiveEntitlements(prisma(), input, { ...transport, preparedUoaRead: receipt }),
    PreparedUoaReadExpired)
  assert.equal(calls, 1)
})
