import assert from 'node:assert/strict'
import crypto from 'node:crypto'
import test from 'node:test'

import {
  prepareUoaEntitlementRead, PreparedUoaReadExpired,
  resolveLiveEntitlementDecision,
  resolveLiveEntitlements,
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
  subject?: string | null
  missingOrganization?: boolean
  teamIds?: string[]
} = {}): UoaLiveEntitlementsPrisma => ({
  organization: { findUnique: async () => input.missingOrganization
    ? null
    : ({ externalOrgId: input.externalOrgId === undefined ? 'uoa-org' : input.externalOrgId }) },
  organizationMember: { findFirst: async () => ({ id: 'member-1' }) },
  user: { findUnique: async () => ({ uoaSub: input.subject !== undefined ? input.subject
    : input.externalOrgId === null ? null : 'subject-1' }) },
  team: { findMany: async () => (input.teamIds ?? ['team-a']).map((id) => ({ id })) },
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

test('a guest team never counts as membership, even beside a full membership in the same organisation', async () => {
  const asked: string[][] = []
  const recording = {
    ...prisma(),
    team: { findMany: async ({ where }: { where: { externalTeamId: { in: string[] } } }) => {
      asked.push(where.externalTeamId.in)
      return where.externalTeamId.in.map((id) => ({ id: `local-${id}` }))
    } },
  } as unknown as UoaLiveEntitlementsPrisma
  const resolved = await resolveLiveEntitlements(recording, {
    organizationId: 'local-org', uoaIdentity: identity, userId: 'user-1',
  }, deps(response({ org_id: 'uoa-org', org_role: 'member', teams: ['uoa-team-a', 'uoa-team-b', 'uoa-team-c'],
    team_roles: { 'uoa-team-a': 'member', 'uoa-team-b': 'guest', 'uoa-team-c': 'auditor' } })))

  assert.deepEqual(asked, [['uoa-team-a']])
  assert.deepEqual(resolved, {
    kind: 'uoa', organizationId: 'local-org', organizationRole: 'member',
    teamIds: ['local-uoa-team-a'], teamRoles: { 'uoa-team-a': 'member' }, userId: 'user-1',
  })
})

test('a guest of the organisation, or a team listed without a role, is no member at all', async () => {
  const guest = await resolveLiveEntitlements(prisma(), {
    organizationId: 'local-org', uoaIdentity: identity, userId: 'user-1',
  }, deps(response({ org_id: 'uoa-org', org_role: 'guest', teams: ['uoa-team-a'],
    team_roles: { 'uoa-team-a': 'guest' } })))
  const roleless = await resolveLiveEntitlements({
    ...prisma(),
    team: { findMany: async ({ where }: { where: { externalTeamId: { in: string[] } } }) =>
      where.externalTeamId.in.map((id) => ({ id })) },
  } as unknown as UoaLiveEntitlementsPrisma, {
    organizationId: 'local-org', uoaIdentity: identity, userId: 'user-1',
  }, deps(response({ org_id: 'uoa-org', org_role: 'member', teams: ['uoa-team-a'] })))

  assert.deepEqual(guest, { kind: 'denied' })
  assert.deepEqual(roleless, {
    kind: 'uoa', organizationId: 'local-org', organizationRole: 'member',
    teamIds: [], teamRoles: {}, userId: 'user-1',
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

test('a background request without original proof cannot borrow a stored identity', async () => {
  const resolved = await resolveLiveEntitlements(prisma(), {
    allowStoredIdentity: true, organizationId: 'local-org', userId: 'user-1',
  }, deps(response({ org_id: 'uoa-org', org_role: 'member', teams: ['uoa-team-a'] })))

  assert.equal(resolved.kind, 'denied')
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

test('device disclosure keeps UOA unavailability distinct from an authoritative denial', async () => {
  const unavailable = await resolveLiveEntitlementDecision(prisma(), {
    organizationId: 'local-org', uoaIdentity: identity, userId: 'user-1',
  }, deps(async () => new Response('temporarily unavailable', { status: 503 })))
  const denied = await resolveLiveEntitlementDecision(prisma(), {
    organizationId: 'local-org', uoaIdentity: identity, userId: 'user-1',
  }, deps(async () => new Response('no', { status: 403 })))

  assert.deepEqual(unavailable, { status: 'unavailable' })
  assert.deepEqual(denied, { status: 'denied' })
})

test('a UOA rate limit, timeout or config-fetch failure is unavailable, never a denial', async () => {
  const decide = (status: number, body = '') => resolveLiveEntitlementDecision(prisma(), {
    organizationId: 'local-org', uoaIdentity: identity, userId: 'user-1',
  }, deps(async () => new Response(body, { status })))

  // The same reading request admission gives them (authorizeUoaRequest): a
  // burst of reads on a slow connection must not revoke what the list shows.
  assert.deepEqual(await decide(429), { status: 'unavailable' })
  assert.deepEqual(await decide(408), { status: 'unavailable' })
  assert.deepEqual(await decide(400, JSON.stringify({ code: 'CONFIG_FETCH_FAILED' })), { status: 'unavailable' })
  assert.deepEqual(await decide(400, JSON.stringify({ code: 'SUBJECT_ASSERTION_INVALID' })), { status: 'denied' })
  assert.deepEqual(await decide(401), { status: 'denied' })
  // Ordinary readers keep their fail-closed shape.
  assert.deepEqual(await resolveLiveEntitlements(prisma(), {
    organizationId: 'local-org', uoaIdentity: identity, userId: 'user-1',
  }, deps(async () => new Response('', { status: 429 }))), { kind: 'denied' })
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
  assert.equal((await resolveLiveEntitlements(prisma({ subject: 'rebound-subject' }), input, consume)).kind, 'denied')
  assert.equal((await resolveLiveEntitlements(prisma(), input, { ...transport,
    preparedUoaRead: JSON.parse(JSON.stringify(receipt)) })).kind, 'denied')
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
