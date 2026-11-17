import assert from 'node:assert/strict'
import test from 'node:test'
import cookie from '@fastify/cookie'
import Fastify from 'fastify'
import type { PrismaClient } from '@prisma/client'
import type { PinnedFetch } from '@nessie/runtime'
import { registerAuthRefreshRoute } from '../src/routes/auth-refresh.js'
import { admitsLandingEntry, issueLandingEntry, type LandingEntry } from '../src/services/landing-entry.js'
import { hashRefreshToken } from '../src/services/refresh-token-crypto.js'
import { UoaRosterUnavailableError } from '../src/services/uoa-org-roster.js'
import { settings } from './support/tenant-host-live-fixture.js'
import { withTeamInterfaces } from './support/team-interface-fakes.js'

const SECRET = 'landing-recovery-test-secret'
const CANONICAL = 'https://nessie.works'
const SLOT = '0123456789abcdef'
const USER = '11111111-1111-4111-8111-111111111111'
const FAMILY = '22222222-2222-4222-8222-222222222222'
const SESSION = '33333333-3333-4333-8333-333333333333'
const ORIGINAL = '44444444-4444-4444-8444-444444444444'

const fixture = () => {
  let reads = 0
  let consumeAttempts = 0
  let failure: 'admission' | 'directory' | 'address' | null = null
  let failOnce = false
  let status = 503
  let linked = true
  const identity = { subject: 'person', organizationId: 'org-acme', teamId: 'team-design',
    tokenVersion: 7, assuranceCredentialId: ORIGINAL }
  const record = { id: 'current-token', userId: USER, familyId: FAMILY, sessionId: SESSION,
    providerId: 'uoa', providerType: 'uoa', tokenHash: hashRefreshToken('held-cookie'),
    expiresAt: new Date(Date.now() + 600_000), revokedAt: null, replacedById: null, replayProtectedUntil: null }
  const prisma = {
    ...withTeamInterfaces({}),
    refreshToken: { findUnique: async () => record, findFirst: async () => record },
    authSession: { findUnique: async () => ({ revokedAt: null }) },
    user: { findUnique: async () => ({ tokenVersion: 2 }) },
    uoaSessionCredential: { findUnique: async () => ({ ...identity, userId: USER, providerId: 'uoa',
      lastLocalTokenId: record.id, refreshTokenExpiresAt: record.expiresAt }) },
    uoaAssuranceCredential: { findUnique: async () => ({ id: ORIGINAL, ...identity, familyId: FAMILY,
      clientDomain: settings.sourceDomain, revokedAt: null, expiresAt: record.expiresAt }) },
    team: { findFirst: async () => ({ id: 'local-team', project: { id: 'local-project', organizationId: 'local-org' } }) },
    scopedSetting: { findMany: async () => [] },
    productAccountLink: { findUnique: async () => ({ id: 'link', status: linked ? 'linked' : 'unlinked',
      uoaSub: identity.subject, uoaTokenVersion: identity.tokenVersion }) },
    // The HTTP tests stop at the actual consume boundary rather than mocking
    // a successful session response and hiding completion behavior.
    $transaction: async () => { consumeAttempts += 1; throw new Error('ordinary refresh consumption reached') },
  } as unknown as PrismaClient
  const entry: LandingEntry = { accountSlot: SLOT, userId: USER, familyId: FAMILY, sessionId: SESSION,
    tokenVersion: 2, expiresAt: Math.floor(Date.now() / 1000) + 300, canonicalOrigin: CANONICAL,
    targetHref: 'https://acme.nessie.works/design/channels',
    target: { kind: 'uoa', organizationId: identity.organizationId, teamId: identity.teamId } }
  const deps = { authSecret: SECRET, adminOrigin: CANONICAL, teamHostBaseDomain: 'nessie.works',
    resolveTeamAddress: async () => {
      if (failure === 'address') throw new UoaRosterUnavailableError('address transport unavailable')
      return { orgSlug: 'acme', teamSlug: 'design' }
    },
    uoaDirectoryRefreshDeps: { settings, resolveHost: async () => ['93.184.216.34'],
      assuranceResolver: async () => 'held-original-reference',
      fetchImpl: (async (_url, init) => {
        reads += 1
        assert.equal(init?.method, 'GET', 'entry recovery retries only the read boundary')
        const jwt = new Headers(init?.headers).get('x-uoa-subject-assertion')!
        const claims = JSON.parse(Buffer.from(jwt.split('.')[1]!, 'base64url').toString())
        assert.equal(claims.sub, identity.subject)
        assert.equal(claims.assurance_ref, 'held-original-reference')
        if (failure === 'admission' || failure === 'directory' && reads >= 2) {
          if (failOnce) failure = null
          return new Response(JSON.stringify({ error: 'An error occurred' }), { status })
        }
        return new Response(JSON.stringify({ org: { org_id: identity.organizationId, org_role: 'member',
          teams: [identity.teamId], team_roles: { [identity.teamId]: 'member' },
          team_directory: [{ orgId: identity.organizationId, teamId: identity.teamId,
            name: 'Design', orgName: 'Acme' }] } }), { status: 200 })
      }) as PinnedFetch,
    },
  }
  return { prisma, entry, deps, consumeAttempts: () => consumeAttempts, readAttempts: () => reads,
    fail: (phase: typeof failure, httpStatus = 503, options: { once?: boolean } = {}) => {
      failure = phase; status = httpStatus; reads = 0; failOnce = options.once ?? false
    },
    unlink: () => { linked = false }, resetReads: () => { reads = 0 } }
}

const appFor = async (f: ReturnType<typeof fixture>) => {
  const app = Fastify()
  await app.register(cookie)
  registerAuthRefreshRoute(app, { authSecret: SECRET, prisma: f.prisma,
    config: { mode: 'selfHosted', auth: {}, api: { rateLimit: {} } }, allowedCorsOrigins: new Set([CANONICAL]),
    parseHeaderValue: (value: string) => value, rateLimiter: { guard: async () => ({ allowed: true }) } } as never,
  { landingEntry: f.deps })
  return app
}

test('entry authority outages return503 without consuming or clearing the source, and the same selector retries', async () => {
  for (const [phase, status] of [
    ['admission', 503], ['admission', 429], ['directory', 503], ['directory', 429],
    ['directory', 400], ['address', 503],
  ] as const) {
    const f = fixture()
    const app = await appFor(f)
    const selector = issueLandingEntry(f.entry, SECRET)
    const request = { method: 'POST' as const, url: '/api/auth/refresh',
      headers: { origin: CANONICAL, cookie: `nessie_refresh_${SLOT}=held-cookie` },
      payload: { landingEntry: selector, landingTarget: f.entry.targetHref } }
    try {
      f.fail(phase, status)
      const unavailable = await app.inject(request)
      assert.equal(unavailable.statusCode, 503, `${phase}/${status}: ${unavailable.body}`)
      assert.equal(unavailable.json().error.code, 'LANDING_ENTRY_UNAVAILABLE')
      assert.equal(unavailable.headers['set-cookie'], undefined)
      assert.equal(f.consumeAttempts(), 0)
      const expectedReads = phase === 'admission' ? 3 : phase === 'directory' && status !== 400 ? 4 : 2
      assert.equal(f.readAttempts(), expectedReads, 'the outage persists through the bounded read attempts')
      f.fail(null)
      assert.equal(await admitsLandingEntry(f.prisma, f.entry, 'held-cookie', f.deps), true)
      f.resetReads()
      const retry = await app.inject(request)
      assert.equal(retry.statusCode, 500)
      assert.equal(retry.json().message, 'ordinary refresh consumption reached')
      assert.equal(f.consumeAttempts(), 1, 'the identical selector resumes ordinary consumption')
      assert.equal(retry.headers['set-cookie'], undefined)
    } finally { await app.close() }
  }
})

test('one transient entry read recovers before ordinary refresh consumes the source exactly once', async () => {
  for (const phase of ['admission', 'directory'] as const) {
    const f = fixture()
    const app = await appFor(f)
    f.fail(phase, 503, { once: true })
    try {
      const response = await app.inject({ method: 'POST', url: '/api/auth/refresh',
        headers: { origin: CANONICAL, cookie: `nessie_refresh_${SLOT}=held-cookie` },
        payload: { landingEntry: issueLandingEntry(f.entry, SECRET), landingTarget: f.entry.targetHref } })
      assert.equal(response.statusCode, 500, response.body)
      assert.equal(response.json().message, 'ordinary refresh consumption reached')
      assert.equal(f.consumeAttempts(), 1, 'GET recovery reaches the single-use consume boundary only once')
      assert.equal(f.readAttempts(), 3, 'one failed GET retries once alongside the other fresh authority read')
      assert.equal(response.headers['set-cookie'], undefined)
    } finally { await app.close() }
  }
})

test('definitive source refusal and lost binding remain401 without consumption or cookie writes', async () => {
  for (const scenario of ['admission', 'directory', 'unlinked'] as const) {
    const f = fixture()
    const app = await appFor(f)
    if (scenario === 'unlinked') f.unlink()
    else f.fail(scenario, 403)
    try {
      const response = await app.inject({ method: 'POST', url: '/api/auth/refresh',
        headers: { origin: CANONICAL, cookie: `nessie_refresh_${SLOT}=held-cookie` },
        payload: { landingEntry: issueLandingEntry(f.entry, SECRET), landingTarget: f.entry.targetHref } })
      assert.equal(response.statusCode, 401, response.body)
      assert.equal(response.json().error.code, 'LANDING_ENTRY_INVALID')
      assert.equal(response.headers['set-cookie'], undefined)
      assert.equal(f.consumeAttempts(), 0)
    } finally { await app.close() }
  }
})
