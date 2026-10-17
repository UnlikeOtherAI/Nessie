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
 * (token exchange, live directory, roster, and billing confirm), the real
 * session token issuers, and the app builder. The cookie callback records
 * whether issuance was reached; these route tests do not exercise encrypted
 * refresh-token persistence. The in-memory Prisma fake lives in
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
// --- @nessie/runtime stub: route and team-admin UOA reads use the real org
// client with its supported pinned-fetch/DNS injection seams. Direct safeFetch
// callers use the same scripted upstream. No fixture request opens a socket.
// The passthrough facade keeps the built runtime's authority parsing intact.
const runtimeDistUrl = new URL('../../packages/runtime/dist/index.js', import.meta.url).href
const runtimeStub = [
  `export * from ${JSON.stringify(runtimeDistUrl)}`,
  `import { requestUoaOrganization as realRequestUoaOrganization,
    readUoaOrgMe as realReadUoaOrgMe } from ${JSON.stringify(runtimeDistUrl)}`,
  'const testFetch = (url, init) => globalThis.fetch(url, init)',
  "const testResolveHost = async () => ['8.8.8.8']",
  'const testDeps = (deps = {}) => ({ ...deps, fetchImpl: deps.fetchImpl ?? testFetch,',
  '  resolveHost: deps.resolveHost ?? testResolveHost })',
  'export const requestUoaOrganization = (settings, path, init, deps) =>',
  '  realRequestUoaOrganization(settings, path, init, testDeps(deps))',
  'export const safeFetch = async (url, init) => globalThis.fetch(url, init)',
  'export const pinnedFetch = async (url, init) => globalThis.fetch(url, init)',
  'export const readUoaOrgMe = (settings, identity, deps = {}, scope) => realReadUoaOrgMe(',
  '  settings, identity, testDeps(deps), scope)',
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
export type MutationSpy = Spy & { cookieIssued: boolean }
export type UpstreamSpy = {
  billingConfirmStatus?: number
  billingConfirms: number
  localeWrites: string[]
  localeWriteStatus?: number
  orgReads: number
  rosterReads: number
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
  return { jwk: JSON.stringify(jwk), pem: privateKey.export({ format: 'pem', type: 'pkcs8' }).toString() }
})()
const TEST_SIGNING_KEY = TEST_JWK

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
  clearUoaTeamDirectoryCache()
  clearUoaDirectoryRefreshState()
  for (const key of SAVED_ENV) savedEnv.set(key, process.env[key])
  process.env.UOA_DOMAIN = UOA_DOMAIN
  process.env.UOA_CONFIG_URL = 'https://nessie.example.com/.well-known/uoa-config'
  process.env.UOA_JWKS_URL = 'https://nessie.example.com/.well-known/jwks.json'
  process.env.UOA_REDIRECT_URL = 'nessie://auth/callback'
  process.env.UOA_CONFIG_JWT_PRIVATE_KEY_B64 = Buffer.from(testPrivateKey.export({ format: 'pem', type: 'pkcs8' })).toString('base64')
  process.env.UOA_CONFIG_JWT_KID = 'test-kid'
  process.env.UOA_CLIENT_SECRET = UOA_CLIENT_SECRET
  process.env.UOA_BILLING_APP_KEY_NESSIE = `uoa_app_${'n'.repeat(32)}`
  process.env.UOA_BILLING_ACTOR_PRIVATE_JWK_NESSIE = TEST_SIGNING_KEY.jwk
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

/** Script exchange, billing, directory, roster and signed freshness HTTP boundaries. */
export const stubUoaUpstream = (
  spy: UpstreamSpy,
  token: string,
): void => {
  const claims = JSON.parse(Buffer.from(token.split('.')[1]!, 'base64url').toString()) as {
    active: { orgId: string; teamId: string }
    sub: string
  }
  const { orgId, teamId } = claims.active
  const rosterPath = `/org/organisations/${encodeURIComponent(orgId)}`
    + `/teams/${encodeURIComponent(teamId)}/members`
  globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = new URL(typeof input === 'string' ? input : input.toString())
    if (url.origin === UOA_BASE_URL && url.pathname === '/org/me'
      && (init?.method ?? 'GET') === 'GET') {
      const headers = new Headers(init?.headers)
      const claims = JSON.parse(Buffer.from(token.split('.')[1]!, 'base64url').toString()) as {
        active: { orgId: string; teamId: string }; sub: string; tv: number
        org: { org_id: string; teams: string[] }
      }
      assert.equal(headers.get('Authorization'), `Bearer ${CLIENT_HASH}`)
      spy.orgReads += 1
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
      return json({ org: { ...claims.org, org_id: orgId, org_role: 'owner', teams: [teamId],
        team_roles: { [teamId]: 'owner' }, pending_invites: [],
        team_directory: claims.org.teams.map((teamId) => ({
          orgId: claims.org.org_id, teamId, name: 'Verified UOA team', orgName: 'Verified UOA organization',
        })),
      } })
    }
    if (url.href.startsWith(`${UOA_BASE_URL}/auth/token`)) {
      return json({
        access_token: token,
        expires_in: 600,
        refresh_token: 'rt-1',
        refresh_token_expires_in: 3600,
        token_type: 'Bearer',
      })
    }
    if (url.href.startsWith(`${UOA_BASE_URL}/billing/v1/`)) {
      spy.billingConfirms += 1
      return new Response(null, { status: spy.billingConfirmStatus ?? 204, headers: { 'cache-control': 'no-store' } })
    }
    if (url.href.startsWith(`${UOA_BASE_URL}/settings/me/global?`)) {
      if (init?.method === 'PATCH') {
        const body = JSON.parse(String(init.body)) as { settings: { locale: string } }
        spy.localeWrites.push(body.settings.locale)
        return json({ settings: { locale: body.settings.locale } }, spy.localeWriteStatus ?? 200)
      }
      return json({ settings: {} })
    }
    if (url.origin === UOA_BASE_URL && url.pathname === rosterPath
      && (init?.method ?? 'GET') === 'GET') {
      spy.rosterReads += 1
      return json({ data: [{ subject: claims.sub, status: 'ACTIVE', orgRole: 'owner',
        teamRole: 'owner', identity: { displayName: ALICE.displayName, email: ALICE.email } }],
      meta: { hasMore: false, nextCursor: null } })
    }
    throw new Error(`unexpected fetch: ${url.href}`)
  }) as typeof globalThis.fetch
}

// --- Shared identity + app plumbing --------------------------------------------
export const AUTH_SECRET = 'test-secret'
export const ORG = 'uoa-org-a'
export const TEAM = 'uoa-team-a'

export const ALICE: FakeUser = {
  email: 'alice@example.com',
  id: randomUUID(),
  tokenVersion: 1,
  displayName: 'Alice Example',
  uoaSub: 'uoa-subject-alice',
}

const { default: Fastify } = await import('fastify')
const { issueSessionToken } = await import('../src/auth/session.js')
const { registerAuthLoginRoute } = await import('../src/routes/auth-login.js')
const { createSessionIssuers } = await import('../src/services/session-issuers.js')
const { clearUoaTeamDirectoryCache } = await import('../src/services/uoa-directory-cache.js')
const { clearUoaDirectoryRefreshState } = await import('../src/services/uoa-directory-refresh.js')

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
          // A provided identity REPLACES the default wholesale — a partial
          // override like { tokenVersion: null } must mint a genuinely
          // malformed bearer, not silently keep the default epoch.
          uoaIdentity: (overrides?.uoaIdentity ?? {
            organizationId: ORG,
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
  const upstream: UpstreamSpy = {
    billingConfirms: 0,
    localeWrites: [],
    orgReads: 0,
    rosterReads: 0,
  }
  stubUoaUpstream(upstream, unsignedJwt({
    active: {
      orgId: overrides?.activeOrgId ?? ORG,
      teamId: overrides?.activeTeamId ?? TEAM,
    },
    client_id: CLIENT_HASH,
    domain: UOA_DOMAIN,
    email: overrides?.email ?? ALICE.email,
    name: ALICE.displayName,
    org: {
      org_id: overrides?.activeOrgId ?? ORG,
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
} & FakeInput

export const buildApp = async (
  spy: MutationSpy,
  options: BuildAppOptions = {},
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
    model: {},
  }
  const deps = {
    authSecret: AUTH_SECRET,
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
    // Real issuers over the fake: the cookie is never actually issued on a
    // refused exchange, and the issued session must carry Alice's id.
    ...createSessionIssuers({
      authSecret: AUTH_SECRET,
      defaultProviderType: 'local',
      prisma: prisma as never,
      tokenTtlSeconds: 3600,
    }),
  }
  registerAuthLoginRoute(app, deps as never, (async () => {
    spy.cookieIssued = true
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
  } = {},
) =>
  app.inject({
    method: 'POST',
    url: '/api/auth/session',
    headers: {
      'content-type': 'application/json',
      ...(input.bearer ? { authorization: `Bearer ${input.bearer}` } : {}),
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
  // session are both still live. The membership shape is projected by that
  // user lookup, and bound fixtures must prove the projection stays empty.
  assert.deepEqual(
    spy.calls.filter((call) =>
      call !== 'user.findUnique:id' && call !== 'refreshToken.findFirst'
      && call !== 'user.include.memberships:0:0:0'),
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
