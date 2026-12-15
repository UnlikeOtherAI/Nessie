import assert from 'node:assert/strict'
import { createHash, generateKeyPairSync, randomUUID, verify } from 'node:crypto'
import { register } from 'node:module'
import { afterEach, beforeEach } from 'node:test'

import {
  makePrisma,
  type FakeInput,
} from './auth-login-team-target-prisma.js'

/**
 * Shared fixture for the team-switch recovery login route tests: module
 * stubs (@nessie/db, @nessie/runtime egress), the scripted UOA upstream
 * (token exchange + billing confirm), the real session issuers, and the app
 * builder. The in-memory Prisma fake lives in
 * auth-login-team-target-prisma.ts; its `model.method` call log lets
 * tests prove the recovery path never resolves a principal by email.
 */

// Use the real package export surface by file URL so transitive consumers do
// not require another hand-maintained list of named exports. Prisma connects
// lazily; the explicit overrides below isolate database and queue effects.
// Rate-limit SQL and scope predicates remain the canonical implementations.
const dbStub = [
  `export * from ${JSON.stringify(new URL('../../packages/db/src/index.ts', import.meta.url).href)}`,
  'export const disconnectPrismaClient = async () => {}',
  'export const getPrismaClient = () => {',
  '  throw new Error("@nessie/db is stubbed in the team-target tests")',
  '}',
  'export const writeAuditEntry = async () => {}',
  'export const enqueueQueueJob = async () => {}',
  'export const enqueueRunExecution = async () => { throw new Error("Unexpected run dispatch in route gate test") }',
  'export const buildVisibleAgentWhere = () => {',
  '  throw new Error("agent visibility is not used by the team-target tests")',
  '}',
  'export const agentInSelectedTeamWhere = () => ({})',
  'export const agentWorkingInTeamWhere = () => ({})',
  'export const buildAgentVisibilityWhere = () => {',
  '  throw new Error("agent visibility is not used by the team-target tests")',
  '}',
  'export const visibleKnowledgeSpaceWhere = () => {',
  '  throw new Error("knowledge-space visibility is not used by the team-target tests")',
  '}',
  'export const listVisibleAgentIdsForUser = async () => {',
  '  throw new Error("agent visibility is not used by the team-target tests")',
  '}',
  'export const writeAuditEntryInTransaction = async () => {}',
  'export const claimTaskEmbeddingInTransaction = async () => {}',
  'export const withSweepLock = async (_db, _name, fn) => ({ ran: true, result: await fn() })',
].join('\n')
const dbStubUrl = `data:text/javascript,${encodeURIComponent(dbStub)}`
// --- @nessie/runtime stub: UOA egress goes through safeFetch, which pins a
// real socket; tests answer the upstream from a globalThis.fetch stub instead.
// Passthrough facade over the built runtime: explicit exports override the
// export-star, so only the two egress helpers are swapped for the fetch stub.
const runtimeDistUrl = new URL('../../packages/runtime/dist/index.js', import.meta.url).href
const runtimeStub = [
  `import { readUoaOrgMe as realReadUoaOrgMe } from ${JSON.stringify(runtimeDistUrl)}`,
  `import { readCurrentUoaSelfProfile as realSelfProfile } from ${JSON.stringify(runtimeDistUrl)}`,
  `import { requestUoaOrganization as realOrgRequest } from ${JSON.stringify(runtimeDistUrl)}`,
  `export * from ${JSON.stringify(runtimeDistUrl)}`,
  'export const readCurrentUoaSelfProfile = (identity, deps = {}) => realSelfProfile(identity, { ...deps,',
  '  resolveHost: async () => ["93.184.216.34"], fetchImpl: (url, init) => globalThis.fetch(url, init) })',
  'export const safeFetch = async (url, init) => globalThis.fetch(url, init)',
  'export const pinnedFetch = async (url, init) => globalThis.fetch(url, init)',
  'export const requestUoaOrganization = (settings, path, init, deps = {}) => realOrgRequest(settings, path, init,',
  '  { ...deps, resolveHost: async () => ["93.184.216.34"], fetchImpl: (url, init) => globalThis.fetch(url, init) })',
  'export const readUoaOrgMe = (settings, identity, deps = {}, scope) => realReadUoaOrgMe(',
  '  settings, identity, { ...deps, resolveHost: async () => ["93.184.216.34"],',
  '    fetchImpl: (url, init) => globalThis.fetch(url, init) }, scope)',
].join('\n')
const runtimeStubUrl = `data:text/javascript,${encodeURIComponent(runtimeStub)}`
const moduleLoader = `
export async function resolve(specifier, context, nextResolve) {
  if (specifier === '@nessie/db') {
    return { shortCircuit: true, url: ${JSON.stringify(dbStubUrl)} }
  }
  if (specifier === '@nessie/runtime') {
    return { shortCircuit: true, url: ${JSON.stringify(runtimeStubUrl)} }
  }
  return nextResolve(specifier, context)
}
`
register(`data:text/javascript,${encodeURIComponent(moduleLoader)}`, import.meta.url)

export type FakeUser = {
  email: string
  id: string
  tokenVersion: number
  displayName?: string
  uoaSub?: string
}

export type Spy = { calls: string[] }
export type MutationSpy = Spy & { cookieIssued: boolean; refreshFamilyId?: string }
export type UpstreamSpy = {
  billingConfirmStatus?: number
  billingConfirms: number
  localeWrites: string[]
  localeReadStatus?: number
  localeWriteStatus?: number
  orgMeReads?: number
  directoryReads?: number
  readModes?: string[]
}

// --- UOA upstream environment -------------------------------------------------
const UOA_BASE_URL = 'https://authentication.unlikeotherai.com'
const UOA_DOMAIN = 'nessie.example.com'
const UOA_CLIENT_SECRET = 'test-uoa-client-secret'
const CLIENT_HASH = createHash('sha256')
  .update(UOA_DOMAIN + UOA_CLIENT_SECRET)
  .digest('hex')
const { privateKey: testPrivateKey } = generateKeyPairSync('rsa', { modulusLength: 2048 })
const TEST_JWK = (() => {
  const privateKey = testPrivateKey
  const jwk = privateKey.export({ format: 'jwk' }) as { kid?: string }
  jwk.kid = 'test-kid'
  return JSON.stringify(jwk)
})()

const SAVED_ENV = [
  'UOA_DOMAIN',
  'UOA_CONFIG_URL',
  'UOA_JWKS_URL',
  'UOA_REDIRECT_URL',
  'UOA_CONFIG_JWT_PRIVATE_KEY_B64',
  'UOA_CONFIG_JWT_KID',
  'UOA_CLIENT_SECRET',
  'UOA_BILLING_APP_KEY_NESSIE',
  'UOA_BILLING_ACTOR_PRIVATE_JWK_NESSIE',
] as const
const savedEnv = new Map<string, string | undefined>()
const realFetch = globalThis.fetch

beforeEach(() => {
  for (const key of SAVED_ENV) savedEnv.set(key, process.env[key])
  process.env.UOA_DOMAIN = UOA_DOMAIN
  process.env.UOA_CONFIG_URL = 'https://nessie.example.com/.well-known/uoa-config'
  process.env.UOA_JWKS_URL = 'https://nessie.example.com/.well-known/jwks.json'
  process.env.UOA_REDIRECT_URL = 'nessie://auth/callback'
  process.env.UOA_CONFIG_JWT_PRIVATE_KEY_B64 = Buffer.from(testPrivateKey.export({ format: 'pem', type: 'pkcs8' })).toString('base64')
  process.env.UOA_CONFIG_JWT_KID = 'test-kid'
  process.env.UOA_CLIENT_SECRET = UOA_CLIENT_SECRET
  process.env.UOA_BILLING_APP_KEY_NESSIE = `uoa_app_${'n'.repeat(32)}`
  process.env.UOA_BILLING_ACTOR_PRIVATE_JWK_NESSIE = TEST_JWK
})

afterEach(() => {
  globalThis.fetch = realFetch
  for (const key of SAVED_ENV) {
    const value = savedEnv.get(key)
    if (value === undefined) {
      delete process.env[key]
    } else {
      process.env[key] = value
    }
  }
})

const unsignedJwt = (claims: Record<string, unknown>): string =>
  `header.${Buffer.from(JSON.stringify(claims)).toString('base64url')}.signature`

const json = (body: unknown, status = 200): Response =>
  new Response(JSON.stringify(body), {
    status,
    headers: { 'content-type': 'application/json' },
  })

/** Script exchange, billing, directory and signed freshness HTTP boundaries. */
export const stubUoaUpstream = (
  spy: UpstreamSpy,
  token: string,
): void => {
  globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = typeof input === 'string' ? input : input.toString()
    // Tenant address resolution: `design` is the exchanged team, any other
    // team label is a sibling the directory does not hold.
    // A team's own address, by id: only the exchanged team has one.
    const addressed = /^\/domain\/teams\/([^/]+)\/address$/.exec(new URL(url).pathname)
    if (addressed) {
      return decodeURIComponent(addressed[1]!) === TEAM
        ? json({ org_slug: 'acme', org_name: 'Acme', team_slug: 'design', team_name: 'Design' })
        : json({ error: 'not_found' }, 404)
    }
    if (new URL(url).pathname.startsWith('/domain/')) {
      const query = new URL(url).searchParams
      return json(new URL(url).pathname.endsWith('/organisations/resolve')
        ? { org_id: ORG, org_name: 'Acme', org_slug: query.get('org') }
        : { org_id: ORG, team_id: query.get('team') === 'design' ? TEAM : 'uoa-team-private' })
    }
    if (url.includes('/org/me')) {
      const headers = new Headers(init?.headers)
      const claims = JSON.parse(Buffer.from(token.split('.')[1]!, 'base64url').toString()) as {
        active: { orgId: string; teamId: string }; sub: string; tv: number; name?: string; email?: string
        org: { org_id: string; teams: string[] }
      }
      assert.equal(new URL(url).pathname, '/org/me')
      assert.equal(headers.get('Authorization'), `Bearer ${CLIENT_HASH}`)
      const assertion = headers.get('X-UOA-Subject-Assertion')
      if (assertion) {
        spy.orgMeReads = (spy.orgMeReads ?? 0) + 1
        assert.match(assertion, /^[^.]+\.[^.]+\.[^.]+$/)
        assert.equal(init?.method, 'GET')
        const [head, body, signature] = assertion.split('.')
        assert.equal(verify('RSA-SHA256', Buffer.from(`${head}.${body}`), testPrivateKey,
          Buffer.from(signature!, 'base64url')), true)
        const subject = JSON.parse(Buffer.from(body!, 'base64url').toString())
        assert.deepEqual(subject.active, claims.active)
        assert.equal(subject.sub, claims.sub)
        assert.equal(subject.tv, claims.tv)
        ;(spy.readModes ??= []).push('subject')
      } else {
        // Login's existing directory read uses the freshly exchanged token.
        spy.directoryReads = (spy.directoryReads ?? 0) + 1
        ;(spy.readModes ??= []).push('directory')
        assert.equal(headers.get('X-UOA-Access-Token'), `Bearer ${token}`)
      }
      return json({ self_identity: { subject: claims.sub, display_name: claims.name ?? null,
        email: claims.email ?? null, avatar_image_url: null }, org: { ...claims.org, org_role: 'owner', pending_invites: [],
        team_directory: claims.org.teams.map((teamId) => ({
          orgId: claims.org.org_id, teamId, name: 'Verified UOA team', orgName: 'Verified UOA organization',
        })),
      } })
    }
    if (url.startsWith(`${UOA_BASE_URL}/auth/token`)) {
      const configUrl = new URL(url).searchParams.get('config_url')
      const teamInterface = configUrl ? new URL(configUrl).searchParams.get('teamInterface') : null
      return json({
        access_token: token,
        ...(teamInterface ? { team_interface: teamInterface } : {}),
        assurance_ref: 'fixture-original-ref',
        assurance_expires_at: new Date(Date.now() + 600_000).toISOString(),
        expires_in: 600,
        refresh_token: 'rt-1',
        refresh_token_expires_in: 3600,
        token_type: 'Bearer',
      })
    }
    if (url.startsWith(`${UOA_BASE_URL}/billing/v1/`)) {
      spy.billingConfirms += 1
      return new Response(null, { status: spy.billingConfirmStatus ?? 204, headers: { 'cache-control': 'no-store' } })
    }
    if (url.startsWith(`${UOA_BASE_URL}/settings/me/global?`)) {
      if (init?.method === 'PATCH') {
        const body = JSON.parse(String(init.body)) as { settings: { locale: string } }
        spy.localeWrites.push(body.settings.locale)
        return json({ settings: { locale: body.settings.locale } }, spy.localeWriteStatus ?? 200)
      }
      return json({ settings: {} }, spy.localeReadStatus ?? 200)
    }
    throw new Error(`unexpected fetch: ${url}`)
  }) as typeof globalThis.fetch
}

// --- Shared identity + app plumbing --------------------------------------------
export const AUTH_SECRET = 'test-secret'
export const ORG = 'uoa-org-a'
export const TEAM = 'uoa-team-a'

const ORIGINAL_PROOF_ID = randomUUID()

export const ALICE: FakeUser = {
  email: 'alice@example.com',
  id: randomUUID(),
  tokenVersion: 1,
  displayName: 'Alice Example',
  uoaSub: 'uoa-subject-alice',
}

const { createUoaAssuranceResolver } = await import('@nessie/runtime')
const { persistUoaAssurance } = await import('../src/services/uoa-assurance.js')
const { authorizeUoaRequest } = await import('../src/services/uoa-request-authorization.js')
const { default: Fastify } = await import('fastify')
const { issueSessionToken } = await import('../src/auth/session.js')
const { registerAuthLoginRoute } = await import('../src/routes/auth-login.js')
const { createSessionIssuers } = await import('../src/services/session-issuers.js')

/** Mint the current Nessie bearer Alice holds while switching teams. */
export const aliceBearer = async (overrides?: {
  org?: string
  providerId?: string
  providerType?: string
  subject?: string
  tv?: number
  uoaIdentity?: Record<string, unknown> | false
}): Promise<string> => (await issueSessionToken(
  {
    org: overrides?.org ?? randomUUID(),
    proj: randomUUID(),
    providerId: overrides?.providerId ?? 'uoa',
    providerType: (overrides?.providerType ?? 'uoa') as never,
    roles: ['owner'],
    sub: overrides?.subject ?? ALICE.id,
    team: randomUUID(),
    tv: overrides?.tv ?? ALICE.tokenVersion,
    ...(overrides?.uoaIdentity === false
      ? {}
      : {
          // A provided identity REPLACES the default wholesale â€” a partial
          // override like { tokenVersion: null } must mint a genuinely
          // malformed bearer, not silently keep the default epoch.
          uoaIdentity: (overrides?.uoaIdentity ?? {
            organizationId: ORG,
            assuranceCredentialId: ORIGINAL_PROOF_ID,
            subject: 'uoa-subject-alice',
            teamId: TEAM,
            tokenVersion: 3,
          }) as never,
        }),
  },
  AUTH_SECRET,
  3600,
)).token

/** UOA's exchange response for a subject returning to the expected team. */
export const stubAliceExchange = (overrides?: {
  activeOrgId?: string
  activeTeamId?: string
  email?: string
  subject?: string
  tv?: number
}): UpstreamSpy => {
  const upstream: UpstreamSpy = { billingConfirms: 0, localeWrites: [] }
  stubUoaUpstream(upstream, unsignedJwt({
    active: {
      orgId: overrides?.activeOrgId ?? ORG,
      teamId: overrides?.activeTeamId ?? TEAM,
    },
    assurance_id: 'fixture-assurance',
    assurance_version: 1,
    client_id: CLIENT_HASH,
    domain: UOA_DOMAIN,
    email: overrides?.email ?? ALICE.email,
    name: ALICE.displayName,
    org: {
      org_id: overrides?.activeOrgId ?? ORG,
      org_role: 'owner', team_roles: { [overrides?.activeTeamId ?? TEAM]: 'member' },
      teams: [overrides?.activeTeamId ?? TEAM],
    },
    sub: overrides?.subject ?? 'uoa-subject-alice',
    tv: overrides?.tv ?? 3,
  }))
  return upstream
}

// --- App builder + request helpers ----------------------------------------------
export type BuildAppOptions = {
  rateLimiter?: { guard: () => Promise<{ allowed: boolean }> }
  /** Team-address routing, for exchanges that name a `browserHandoff` target. */
  teamHosts?: { allowedCorsOrigins: Set<string>; teamHostBaseDomain: string }
} & FakeInput

export const buildApp = async (
  spy: MutationSpy,
  { teamHosts, ...options }: BuildAppOptions = {},
) => {
  const app = Fastify({ logger: false })
  const prisma = makePrisma(spy, {
    users: [ALICE],
    // Organizations map 1:1 to UOA organisations: the seeded org mirrors the
    // exchange's UOA org by default, so recovery's target-org resolution finds
    // it rather than materializing a sibling.
    organizationExternalOrgId: ORG,
    ...options,
    organizationId: options.organizationId ?? randomUUID(),
  })
  await persistUoaAssurance(prisma as never, { subject: 'uoa-subject-alice', organizationId: ORG,
    teamId: TEAM, tokenVersion: 3, assuranceCredentialId: ORIGINAL_PROOF_ID }, {
    id: ORIGINAL_PROOF_ID, assuranceId: 'fixture-source-assurance', reference: 'fixture-source-ref',
    clientDomain: UOA_DOMAIN, expiresAt: new Date(Date.now() + 600_000),
  }, 'fixture-assurance-key')
  const config = {
    api: {
      rateLimit: {
        loginIp: { max: 1_000, windowMs: 60_000 },
        loginAccount: { max: 1_000, windowMs: 60_000 },
      },
    },
    auth: {
      autoRedirectToSso: false,
      providers: [
        {
          autoRedirect: false,
          enabled: true,
          label: 'UnlikeOtherAI',
          providerId: 'uoa',
          type: 'uoa',
        },
      ],
      refreshTokenTtlSeconds: 3600,
    },
    automaticMembership: { enabled: false },
    teamData: { enabled: false },
    model: {},
  }
  const deps = {
    authSecret: AUTH_SECRET,
    encryptionKeyRing: 'fixture-assurance-key',
    uoaAssuranceResolver: createUoaAssuranceResolver(prisma as never, 'fixture-assurance-key'),
    config,
    prisma,
    fileService: null,
    ledgerIdentity: null,
    sharedModelClient: null,
    getAuthorizationToken: (request: { headers: Record<string, string | string[] | undefined> }) => {
      const header = request.headers.authorization
      if (typeof header !== 'string') return null
      const [scheme, token] = header.split(' ')
      return scheme === 'Bearer' && token ? token : null
    },
    rateLimiter: options.rateLimiter ?? { guard: async () => ({ allowed: true }) },
    ...teamHosts,
    // Real issuers over the fake: the cookie is never actually issued on a
    // refused exchange, and the issued session must carry Alice's id.
    ...createSessionIssuers({
      authSecret: AUTH_SECRET,
      defaultProviderType: 'local',
      prisma: prisma as never,
      tokenTtlSeconds: 3600,
      authorizeUoaRequest: (org, identity) => authorizeUoaRequest(org, identity, {
        fetchImpl: (url, init) => globalThis.fetch(url, init),
        resolveHost: async () => ['93.184.216.34'],
        assuranceResolver: createUoaAssuranceResolver(prisma as never, 'fixture-assurance-key'),
      }),
    }),
  }
  registerAuthLoginRoute(app, deps as never, (async (_request: unknown, _reply: unknown,
    params: { familyId?: string }) => {
    spy.cookieIssued = true
    spy.refreshFamilyId = params.familyId
  }) as never)
  await app.ready()
  return app
}

export const recoveryExchange = (
  app: Awaited<ReturnType<typeof buildApp>>,
  input: {
    bearer?: string
    code?: string
    codeVerifier?: string
    omitCodeVerifier?: boolean
    expectedTeam?: { organizationId: string; teamId: string }
    locale?: string
    providerId?: string
    redirectUri?: string
    browserHandoff?: unknown
    activeTeamHandoff?: unknown
    accountSlot?: string
  } = {},
) =>
  app.inject({
    method: 'POST',
    url: '/api/auth/session',
    headers: {
      'content-type': 'application/json',
      ...(input.bearer ? { authorization: `Bearer ${input.bearer}` } : {}),
      ...(input.accountSlot ? { 'x-nessie-account-slot': input.accountSlot } : {}),
    },
    payload: JSON.stringify({
      code: input.code ?? 'code-1',
      ...(input.omitCodeVerifier
        ? {}
        : { codeVerifier: input.codeVerifier ?? 'verifier-1' }),
      providerId: input.providerId ?? 'uoa',
      ...(input.locale ? { locale: input.locale } : {}),
      redirectUri: input.redirectUri ?? 'nessie://auth/callback',
      ...(input.expectedTeam
        ? { expectedTeam: input.expectedTeam }
        : {}),
      ...(input.browserHandoff ? { browserHandoff: input.browserHandoff } : {}),
      ...(input.activeTeamHandoff !== undefined ? { activeTeamHandoff: input.activeTeamHandoff } : {}),
    }),
  })

/** The refusal leaves no trace: no billing confirm, no local write, no cookie. */
export const assertUntouched = (
  response: Awaited<ReturnType<Awaited<ReturnType<typeof buildApp>>['inject']>>,
  spy: MutationSpy,
  upstream: UpstreamSpy,
): void => {
  assert.equal(response.statusCode, 401)
  assert.equal(response.headers['set-cookie'], undefined)
  assert.equal(spy.cookieIssued, false)
  assert.equal(upstream.billingConfirms, 0)
  // The only permitted database traffic is proving the bearer user and exact
  // session are both still live.
  assert.deepEqual(
    spy.calls.filter((call) =>
      call !== 'user.findUnique:id' && call !== 'refreshToken.findFirst'),
    [],
  )
}

/** Recovery never touches identity by email and never creates/updates a user. */
export const assertNoEmailIdentityTraffic = (spy: MutationSpy): void => {
  assert.equal(
    spy.calls.filter((call) =>
      call === 'user.findUnique:email'
      || call === 'user.create'
      || call === 'user.update').length,
    0,
  )
}
