import assert from 'node:assert/strict'
import test from 'node:test'
import type { PrismaClient } from '@prisma/client'
import cookie from '@fastify/cookie'
import Fastify from 'fastify'
import { issueLandingEntry, verifyLandingEntry, landingEntryHref, admitsLandingEntry,
  loadLandingEntrySource, type LandingEntry } from '../src/services/landing-entry.js'
import { matchesLandingEntryTarget } from '../src/services/landing-entry.js'
import { issueTenantSessionHandoff, verifyTenantSessionHandoff } from '../src/services/tenant-session-handoff.js'
import { readLandingTeams } from '../src/services/landing-teams.js'
import { registerAuthRefreshRoute } from '../src/routes/auth-refresh.js'
import { deriveRefreshTokenSuccessor, hashRefreshToken } from '../src/services/refresh-token-crypto.js'
import { REFRESH_TOKEN_REPLAY_GRACE_MS } from '../src/services/refresh-token-family.js'
import type { SignedInScope } from '../src/services/signed-in-scope.js'
import { withTeamInterfaces } from './support/team-interface-fakes.js'

const SECRET = 'landing-entry-evaluation-secret'
const CANONICAL = 'https://nessie.works'
const SLOT = '0123456789abcdef'
const USER = '11111111-1111-4111-8111-111111111111'
const FAMILY = '22222222-2222-4222-8222-222222222222'
const SESSION = '33333333-3333-4333-8333-333333333333'
const TEAM = '44444444-4444-4444-8444-444444444444'
const ORG = '55555555-5555-4555-8555-555555555555'
const PROJECT = '66666666-6666-4666-8666-666666666666'
const base = (): LandingEntry => ({ accountSlot: SLOT, userId: USER, familyId: FAMILY, sessionId: SESSION,
  tokenVersion: 2, expiresAt: Math.floor(Date.now() / 1000) + 300,
  canonicalOrigin: CANONICAL, targetHref: `${CANONICAL}/channels`, target: { kind: 'local', teamId: TEAM } })
const entryDeps = { authSecret: SECRET, adminOrigin: CANONICAL,
  teamHostBaseDomain: undefined, resolveTeamAddress: async () => null }

function fixture() {
  const now = new Date()
  const row = { id: 'token-current', userId: USER, familyId: FAMILY, sessionId: SESSION, providerId: 'local',
    providerType: 'local-bootstrap', tokenHash: hashRefreshToken('current-cookie'), revokedAt: null as Date | null,
    replacedById: null, replayProtectedUntil: null, expiresAt: new Date(now.getTime() + 600_000) }
  let revoked = false
  let tokenVersion = 2
  const user = () => ({ tokenVersion, organizationMembers: [{ organizationId: ORG, role: 'owner' }],
    projectMembers: [{ projectId: PROJECT }], teamMembers: [{ teamId: TEAM }] })
  const prisma = {
    // `/me`'s memberships carry each team's interface; every team here is work.
    ...withTeamInterfaces({}),
    refreshToken: {
      findUnique: async ({ where }: { where: { tokenHash: string } }) => where.tokenHash === row.tokenHash ? row : null,
      findFirst: async () => row.revokedAt ? null : row,
    },
    authSession: { findUnique: async () => ({ revokedAt: revoked ? new Date() : null }) },
    user: { findUnique: async () => user() },
    organizationMember: { findMany: async () => [{ organizationId: ORG, role: 'owner', organization: { id: ORG, name: 'Org' } }] },
    projectMember: { findMany: async () => [{ projectId: PROJECT, project: { id: PROJECT, name: 'Project', organizationId: ORG } }] },
    teamMember: { findMany: async () => [{ teamId: TEAM, team: { id: TEAM, name: 'Team',
      project: { id: PROJECT, teamId: null }, projects: [] } }] },
    scopedSetting: { findMany: async () => [] },
  } as unknown as PrismaClient
  return { prisma, row, revoke: () => { revoked = true }, resetEpoch: () => { tokenVersion += 1 } }
}

test('selectors bind purpose, canonical origin, exact target and expiry without carrying credentials', () => {
  const input = base()
  const selector = issueLandingEntry(input, SECRET)
  assert.deepEqual(verifyLandingEntry(selector, SECRET, CANONICAL, input.targetHref), input)
  for (const [secret, origin, target, now] of [
    ['wrong', CANONICAL, input.targetHref, Date.now()],
    [SECRET, 'https://app.nessie.works', input.targetHref, Date.now()],
    [SECRET, CANONICAL, `${input.targetHref}?other`, Date.now()],
    [SECRET, CANONICAL, input.targetHref, input.expiresAt * 1000],
  ] as const) assert.equal(verifyLandingEntry(selector, secret, origin, target, now), null)
  assert.equal(verifyLandingEntry(`${selector}x`, SECRET, CANONICAL, input.targetHref), null)
  assert.equal(verifyTenantSessionHandoff(selector, SECRET, CANONICAL), null)
  const { accountSlot, familyId, sessionId, userId, tokenVersion } = input
  const handoff = issueTenantSessionHandoff({ accountSlot, familyId, sessionId, userId, tokenVersion,
    targetOrigin: CANONICAL }, SECRET)
  assert.equal(verifyLandingEntry(handoff, SECRET, CANONICAL, input.targetHref), null)
  const link = new URL(landingEntryHref(input, SECRET))
  assert.equal(link.origin, CANONICAL)
  assert.equal(link.pathname, '/login')
  assert.equal(link.searchParams.get('return'), input.targetHref)
  assert.equal(new URLSearchParams(link.hash.slice(1)).get('nessie-entry'), selector)
  assert.doesNotMatch(Buffer.from(selector.split('.')[0]!, 'base64url').toString(), /refreshToken|accessToken|assurance_ref/)
})

test('a current descendant cookie admits only its original family, person, session and epoch', async () => {
  const f = fixture()
  assert.equal(await admitsLandingEntry(f.prisma, base(), 'current-cookie', entryDeps), true)
  // The selector contains no old token hash: a normal descendant remains the same sign-in.
  f.row.id = 'token-descendant'
  f.row.tokenHash = hashRefreshToken('rotated-cookie')
  assert.equal(await admitsLandingEntry(f.prisma, base(), 'rotated-cookie', entryDeps), true)
  assert.equal(await admitsLandingEntry(f.prisma, base(), 'current-cookie', entryDeps), false)
  for (const change of [{ userId: ORG }, { familyId: ORG }, { sessionId: ORG }]) {
    assert.equal(await admitsLandingEntry(f.prisma, { ...base(), ...change }, 'rotated-cookie', entryDeps), false)
  }
  f.resetEpoch()
  assert.equal(await admitsLandingEntry(f.prisma, base(), 'rotated-cookie', entryDeps), false)
})

test('entry accepts only a cryptographically verified recent predecessor without rotating or revoking it', async () => {
  const f = fixture()
  const now = new Date()
  const oldRaw = 'current-cookie'
  const descendantRaw = deriveRefreshTokenSuccessor(oldRaw, SECRET)
  const predecessor = { ...f.row, id: 'token-before-rotation', revokedAt: now, replacedById: f.row.id }
  f.row.tokenHash = hashRefreshToken(descendantRaw)
  f.prisma.refreshToken.findUnique = (async ({ where }: { where: { tokenHash?: string; id?: string } }) =>
    [predecessor, f.row].find(row => row.id === where.id || row.tokenHash === where.tokenHash) ?? null) as never
  assert.equal(await admitsLandingEntry(f.prisma, base(), oldRaw, entryDeps, now), true)
  assert.equal(await admitsLandingEntry(f.prisma, base(), descendantRaw, entryDeps, now), true)
  predecessor.revokedAt = new Date(now.getTime() - REFRESH_TOKEN_REPLAY_GRACE_MS - 1)
  assert.equal(await admitsLandingEntry(f.prisma, base(), oldRaw, entryDeps, now), false)
  assert.equal(await admitsLandingEntry(f.prisma, base(), descendantRaw, entryDeps, now), true,
    'rejected entry does not revoke the healthy source family')
  predecessor.revokedAt = now
  f.row.tokenHash = hashRefreshToken('unrelated-cookie')
  assert.equal(await admitsLandingEntry(f.prisma, base(), oldRaw, entryDeps, now), false)
})

test('revoked sessions, ended families and lost target membership never acquire an alternative account', async () => {
  const f = fixture()
  assert.equal(await admitsLandingEntry(f.prisma, { ...base(), target: { kind: 'local', teamId: ORG } },
    'current-cookie', entryDeps), false)
  f.revoke()
  assert.equal(await admitsLandingEntry(f.prisma, base(), 'current-cookie', entryDeps), false)
  const ended = fixture()
  ended.row.revokedAt = new Date()
  assert.equal(await admitsLandingEntry(ended.prisma, base(), 'current-cookie', entryDeps), false)
})

test('the homepage publishes a cookie-bound canonical entry alongside its unchanged verified href', async () => {
  const f = fixture()
  const teams = await readLandingTeams(f.prisma, [{ rawToken: 'current-cookie', slot: SLOT }],
    { ...entryDeps, authSecret: SECRET })
  assert.equal(teams[0]?.href, `${CANONICAL}/channels`)
  const link = new URL(teams[0]!.entryHref!)
  const selector = new URLSearchParams(link.hash.slice(1)).get('nessie-entry')!
  const selected = verifyLandingEntry(selector, SECRET, CANONICAL, link.searchParams.get('return')!)!
  assert.equal(selected.accountSlot, SLOT)
  assert.equal(selected.familyId, FAMILY)
  assert.equal(selected.expiresAt, Math.floor(f.row.expiresAt.getTime() / 1000))
})

test('upstream and original-proof expiry cap a UOA selector, and missing/revoked proof refuses issuance', async () => {
  const f = fixture()
  f.row.providerId = 'uoa'
  f.row.providerType = 'uoa'
  const identity = { subject: 'person', organizationId: 'uoa-org', teamId: 'uoa-team', tokenVersion: 4,
    assuranceCredentialId: '77777777-7777-4777-8777-777777777777' }
  const original = { id: identity.assuranceCredentialId, familyId: FAMILY, ...identity, clientDomain: 'nessie.works',
    revokedAt: null as Date | null, expiresAt: new Date(Date.now() + 180_000) }
  const credential = { ...identity, userId: USER, providerId: 'uoa', lastLocalTokenId: f.row.id,
    refreshTokenExpiresAt: new Date(Date.now() + 240_000) }
  Object.assign(f.prisma, { uoaSessionCredential: { findUnique: async () => credential },
    uoaAssuranceCredential: { findUnique: async () => original } })
  const scope = { kind: 'uoa', identity, context: { organizationId: ORG, projectId: PROJECT, teamId: TEAM }, uoaTeams: [] } as SignedInScope
  assert.equal((await loadLandingEntrySource(f.prisma, f.row, scope, SLOT, new Date()))?.expiresAt,
    Math.floor(original.expiresAt.getTime() / 1000))
  credential.refreshTokenExpiresAt = new Date(Date.now() + 120_000)
  assert.equal((await loadLandingEntrySource(f.prisma, f.row, scope, SLOT, new Date()))?.expiresAt,
    Math.floor(credential.refreshTokenExpiresAt.getTime() / 1000))
  original.revokedAt = new Date()
  assert.equal(await loadLandingEntrySource(f.prisma, f.row, scope, SLOT, new Date()), null)
  original.revokedAt = null
  const missingProof = { ...scope, identity: { ...identity, assuranceCredentialId: undefined } } as SignedInScope
  assert.equal(await loadLandingEntrySource(f.prisma, f.row, missingProof, SLOT, new Date()), null)
  Object.assign(f.prisma, { uoaSessionCredential: { findUnique: async () =>
    ({ ...credential, assuranceCredentialId: undefined }) } })
  assert.equal(await admitsLandingEntry(f.prisma, base(), 'current-cookie', entryDeps), false)
})

test('the same stable target must still be held and resolve to the signed address after reallocation', async () => {
  const scope = { kind: 'uoa', uoaTeams: [{ organizationId: 'org-a', teamId: 'team-a' }] } as SignedInScope
  const entry = { ...base(), target: { kind: 'uoa' as const, organizationId: 'org-a', teamId: 'team-a' },
    targetHref: 'https://acme.nessie.works/design/channels' }
  let address: { orgSlug: string; teamSlug: string } | null = { orgSlug: 'acme', teamSlug: 'design' }
  const lookedUp: string[] = []
  const deps = { ...entryDeps, teamHostBaseDomain: 'nessie.works',
    resolveTeamAddress: async (id: string) => { lookedUp.push(id); return address } }
  assert.equal(await matchesLandingEntryTarget(scope, entry, deps), true)
  address = { orgSlug: 'acme', teamSlug: 'renamed' }
  assert.equal(await matchesLandingEntryTarget(scope, entry, deps), false)
  address = null
  assert.equal(await matchesLandingEntryTarget(scope, entry, deps), false)
  assert.deepEqual(lookedUp, ['team-a', 'team-a', 'team-a'])
  address = { orgSlug: 'acme', teamSlug: 'design' }
  assert.equal(await matchesLandingEntryTarget({ ...scope,
    uoaTeams: [{ organizationId: 'org-b', teamId: 'team-b' }] } as SignedInScope, entry, deps), false)
})

test('deduplication replaces an inactive candidate and its entire source binding together', async () => {
  const f = fixture()
  const OTHER = '77777777-7777-4777-8777-777777777777'
  const USER_A = '88888888-8888-4888-8888-888888888888'
  const FAMILY_A = '99999999-9999-4999-8999-999999999999'
  const first = { ...f.row, userId: USER_A, familyId: FAMILY_A, tokenHash: hashRefreshToken('first-cookie') }
  const read = f.prisma.refreshToken.findUnique
  f.prisma.refreshToken.findUnique = (async ({ where }: { where: { tokenHash: string } }) =>
    where.tokenHash === first.tokenHash ? first : read({ where })) as never
  f.prisma.user.findUnique = (async ({ where }: { where: { id: string } }) => ({ tokenVersion: 2,
    organizationMembers: [{ organizationId: ORG, role: 'owner' }], projectMembers: [{ projectId: PROJECT }],
    teamMembers: [{ teamId: where.id === USER_A ? OTHER : TEAM }] })) as never
  const member = (id: string) => ({ teamId: id, team: { id, name: id === TEAM ? 'Shared' : 'Other',
    project: { id: PROJECT, teamId: null }, projects: [] } })
  f.prisma.teamMember.findMany = (async ({ where }: { where: { userId: string } }) =>
    where.userId === USER_A ? [member(TEAM), member(OTHER)] : [member(TEAM)]) as never
  const teams = await readLandingTeams(f.prisma,
    [{ rawToken: 'first-cookie', slot: 'fedcba9876543210' }, { rawToken: 'current-cookie', slot: SLOT }],
    { ...entryDeps, authSecret: SECRET })
  const shared = teams.filter(team => team.label === 'Shared')
  assert.equal(shared.length, 1)
  assert.equal(shared[0]!.active, true)
  const link = new URL(shared[0]!.entryHref!)
  const selector = new URLSearchParams(link.hash.slice(1)).get('nessie-entry')!
  const binding = verifyLandingEntry(selector, SECRET, CANONICAL, `${CANONICAL}/channels`)!
  assert.equal(binding.accountSlot, SLOT)
  assert.equal(binding.familyId, FAMILY)
  assert.equal(binding.userId, USER)
})

test('refresh rejects invalid entry alternatives and unrelated cookies before any rotation or cookie write', async () => {
  const f = fixture()
  let rotations = 0
  f.prisma.$transaction = (async () => { rotations += 1; throw new Error('unexpected rotation') }) as never
  const app = Fastify()
  await app.register(cookie)
  registerAuthRefreshRoute(app, { authSecret: SECRET, prisma: f.prisma,
    config: { mode: 'selfHosted', auth: {}, api: { rateLimit: {} } }, allowedCorsOrigins: new Set([CANONICAL]),
    teamHostBaseDomain: 'nessie.works', parseHeaderValue: (value: string) => value,
    rateLimiter: { guard: async () => ({ allowed: true }) } } as never, { landingEntry: entryDeps })
  const entry = base()
  const landingEntry = issueLandingEntry(entry, SECRET)
  try {
    for (const item of [
      { payload: { landingEntry, landingTarget: entry.targetHref }, cookie: 'nessie_refresh_fedcba9876543210=current-cookie' },
      { payload: { landingEntry, landingTarget: entry.targetHref }, cookie: `nessie_refresh_${SLOT}=wrong-cookie` },
      { payload: { landingEntry: `${landingEntry}x`, landingTarget: entry.targetHref }, cookie: `nessie_refresh_${SLOT}=current-cookie` },
      { payload: { landingEntry: issueLandingEntry({ ...entry, expiresAt: Math.floor(Date.now() / 1000) - 1 }, SECRET),
        landingTarget: entry.targetHref }, cookie: `nessie_refresh_${SLOT}=current-cookie` },
      { payload: { landingEntry, landingTarget: `${entry.targetHref}?tampered` }, cookie: `nessie_refresh_${SLOT}=current-cookie` },
      { payload: { landingEntry }, cookie: `nessie_refresh_${SLOT}=current-cookie` },
      { payload: { landingEntry, landingTarget: entry.targetHref, handoff: 'other' }, cookie: `nessie_refresh_${SLOT}=current-cookie` },
      { payload: { landingEntry, landingTarget: entry.targetHref, frameRefreshToken: 'a'.repeat(43) }, cookie: `nessie_refresh_${SLOT}=current-cookie` },
    ]) {
      const response = await app.inject({ method: 'POST', url: '/api/auth/refresh',
        headers: { origin: CANONICAL, cookie: item.cookie }, payload: item.payload })
      assert.ok([400, 401].includes(response.statusCode), response.body)
      assert.equal(response.headers['set-cookie'], undefined)
    }
    const wrongOrigin = await app.inject({ method: 'POST', url: '/api/auth/refresh',
      headers: { origin: 'https://acme.nessie.works', cookie: `nessie_refresh_${SLOT}=current-cookie` },
      payload: { landingEntry, landingTarget: entry.targetHref } })
    assert.equal(wrongOrigin.statusCode, 401)
    const noOrigin = await app.inject({ method: 'POST', url: '/api/auth/refresh',
      headers: { cookie: `nessie_refresh_${SLOT}=current-cookie` }, payload: { landingEntry, landingTarget: entry.targetHref } })
    assert.equal(noOrigin.statusCode, 401)
    assert.equal(rotations, 0)
  } finally { await app.close() }
})
