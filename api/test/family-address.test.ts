import assert from 'node:assert/strict'
import test from 'node:test'

import Fastify, { type FastifyInstance } from 'fastify'

// The roster client and the sign-in config read the environment at call time,
// so it is set before the route modules are imported.
process.env.UOA_DOMAIN ??= 'api.example.test'
process.env.UOA_CONFIG_URL ??= 'https://api.example.test/api/auth/sso/config'
process.env.UOA_JWKS_URL ??= 'https://api.example.test/.well-known/jwks.json'
process.env.UOA_REDIRECT_URL ??= 'https://nessie.test/login'
process.env.UOA_CONFIG_JWT_KID ??= 'test-kid'
process.env.UOA_CONFIG_JWT_PRIVATE_KEY_B64 ??= Buffer.from('not-a-real-key').toString('base64')
process.env.UOA_CLIENT_SECRET ??= 'test-client-secret'

const FAMILY = 'https://family.nessie.test'
process.env.NESSIE_FAMILY_ORIGIN = FAMILY

const {
  assertFamilyOriginConfigured, familyNativeSignInRedirectUrl, familySignInRedirectUrl, interfaceAppOfHost, interfaceAppUrl, readFamilyOrigin,
} = await import('../src/lib/family-origin.js')
const { isOriginAllowed } = await import('../src/lib/server-origin-policy.js')
const {
  buildUoaAuthorizeUrl, ensureAllowedRedirectUrl, ensureExchangeRedirectUrl,
} = await import('../src/services/uoa-auth.js')
const { loadUoaSettings } = await import('@nessie/team-admin')
const { generatedOrganisationAddress } = await import('../src/services/generated-organisation-address.js')
const { registerTeamProvisioningRoutes } = await import('../src/routes/team-provisioning.js')
const { withTeamInterfaces } = await import('./support/team-interface-fakes.js')

const withOrigin = (value: string | undefined, run: () => void): void => {
  const before = process.env.NESSIE_FAMILY_ORIGIN
  if (value === undefined) delete process.env.NESSIE_FAMILY_ORIGIN
  else process.env.NESSIE_FAMILY_ORIGIN = value
  try { run() } finally { process.env.NESSIE_FAMILY_ORIGIN = before }
}

test('the family origin is a bare https origin, or http on localhost for development', () => {
  for (const good of ['https://family.nessie.works', 'https://family.nessie.works/', 'http://family.localhost:5575']) {
    withOrigin(good, () => {
      assert.doesNotThrow(assertFamilyOriginConfigured)
      assert.equal(readFamilyOrigin(), good.replace(/\/$/, ''))
    })
  }
  for (const bad of ['http://family.nessie.works', 'https://family.nessie.works/app', 'family.nessie.works',
    'https://user:pass@family.nessie.works', 'https://family.nessie.works?x=1']) {
    withOrigin(bad, () => {
      assert.throws(assertFamilyOriginConfigured, `${bad} must be refused at start`)
      assert.equal(readFamilyOrigin(), undefined)
    })
  }
  withOrigin(undefined, () => {
    assert.doesNotThrow(assertFamilyOriginConfigured)
    assert.equal(interfaceAppUrl('family'), null)
    assert.equal(familySignInRedirectUrl(), null)
    assert.equal(familyNativeSignInRedirectUrl(), null)
  })
})

test('every family lives at the family origin’s /app; a work team has no interface address', () => {
  assert.equal(interfaceAppUrl('family'), `${FAMILY}/app`)
  assert.equal(interfaceAppUrl('work'), null)
  assert.equal(familySignInRedirectUrl(), `${FAMILY}/app/login`)
})

test('the family host is named by exact comparison, never a suffix test', () => {
  assert.deepEqual(interfaceAppOfHost('family.nessie.test'), { interface: 'family', basePath: '/app' })
  assert.deepEqual(interfaceAppOfHost('FAMILY.nessie.test.'), { interface: 'family', basePath: '/app' })
  for (const nearMiss of ['evil-family.nessie.test', 'family.nessie.test.evil.test', 'x.family.nessie.test',
    'nessie.test', 'familynessie.test']) {
    assert.equal(interfaceAppOfHost(nearMiss), null, nearMiss)
  }
})

test('CORS admits the family origin as a listed origin, and refuses its look-alikes', () => {
  const allowedOrigins = new Set([FAMILY])
  const allowed = (origin: string) => isOriginAllowed({ origin, allowedOrigins, mode: 'hosted' })
  assert.equal(allowed(FAMILY), true)
  for (const nearMiss of ['https://evil-family.nessie.test', 'https://family.nessie.test.evil.test',
    'http://family.nessie.test', 'https://family.nessie.test:8443', 'https://a.family.nessie.test']) {
    assert.equal(allowed(nearMiss), false, nearMiss)
  }
})

test('sign-in may return to the family app’s /login, and to nothing that merely resembles it', () => {
  const settings = loadUoaSettings()
  assert.doesNotThrow(() => ensureAllowedRedirectUrl(settings, `${FAMILY}/app/login`))
  assert.doesNotThrow(() => ensureExchangeRedirectUrl(settings, `${FAMILY}/app/login`))
  for (const nearMiss of [`${FAMILY}/login`, `${FAMILY}/app/login?x=1`, 'https://evil-family.nessie.test/app/login',
    'https://family.nessie.test.evil.test/app/login']) {
    assert.throws(() => ensureAllowedRedirectUrl(settings, nearMiss), nearMiss)
  }
})

test('the Nessie Family app returns to its own scheme, registered beside the family address', () => {
  const settings = loadUoaSettings()
  assert.equal(familyNativeSignInRedirectUrl(), 'nessie-family://auth/callback')
  assert.doesNotThrow(() => ensureAllowedRedirectUrl(settings, 'nessie-family://auth/callback'))
  assert.doesNotThrow(() => ensureExchangeRedirectUrl(settings, 'nessie-family://auth/callback'))
  // The Nessie app's own return is unchanged.
  assert.doesNotThrow(() => ensureAllowedRedirectUrl(settings, 'nessie://auth/callback'))
  for (const nearMiss of ['nessie-family://auth/callback?x=1', 'nessie-family://auth/callback/',
    'nessie-family://auth', 'nessie-familyx://auth/callback', 'nessie-family:auth/callback']) {
    assert.throws(() => ensureAllowedRedirectUrl(settings, nearMiss), nearMiss)
  }
  // A deployment without a family address registers no family app either.
  withOrigin(undefined, () => {
    assert.throws(() => ensureAllowedRedirectUrl(loadUoaSettings(), 'nessie-family://auth/callback'))
  })
  // Enterprise sign-in stays a browser-only flow for the family app too.
  assert.throws(() => buildUoaAuthorizeUrl({
    codeChallenge: 'challenge', redirectUri: 'nessie-family://auth/callback', ssoIntent: 'intent', state: 's',
  }), /browser/)
  const authorize = new URL(buildUoaAuthorizeUrl({ codeChallenge: 'challenge', redirectUri: 'nessie-family://auth/callback' }))
  assert.equal(authorize.searchParams.get('redirect_url'), 'nessie-family://auth/callback')
})

test('a family’s organisation address is random, legal for UOA and never derived from its name', () => {
  const seen = new Set<string>()
  for (let index = 0; index < 200; index += 1) {
    const label = generatedOrganisationAddress()
    assert.match(label, /^family-[a-z2-7]{20}$/)
    assert.match(label, /^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/)
    seen.add(label)
  }
  assert.equal(seen.size, 200)
})

const KEY = 'gate-key'
const BASE = 'nessie.test'

/** UOA holds a work organisation `acme` (team `design`) and a family `family-xyz` (its one team `home`). */
const uoaFetch = async (url: URL): Promise<Response> => {
  const json = (status: number, body: unknown): Response =>
    new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } })
  const org = url.searchParams.get('org')
  if (url.pathname === '/domain/organisations/resolve') {
    if (org === 'acme') return json(200, { ok: true, org_id: 'org-work', org_name: 'Acme', org_slug: 'acme' })
    if (org === 'family-xyz') return json(200, { ok: true, org_id: 'org-family', org_name: 'The Carters', org_slug: org })
  }
  if (url.pathname === '/domain/teams/resolve') {
    if (org === 'acme' && url.searchParams.get('team') === 'design') {
      return json(200, { ok: true, team_id: 'team-work', org_id: 'org-work' })
    }
    if (org === 'family-xyz' && url.searchParams.get('team') === 'home') {
      return json(200, { ok: true, team_id: 'team-family', org_id: 'org-family' })
    }
  }
  return json(404, { ok: false, error: 'NOT_FOUND' })
}

const buildApp = (): FastifyInstance => {
  const app = Fastify({ logger: false })
  registerTeamProvisioningRoutes(app, {
    prisma: withTeamInterfaces({ organization: { findUnique: async () => null } },
      { externalOrgIds: ['org-family'], externalTeamIds: ['team-family'] }),
    requireActorContext: () => null,
    requireUserActor: () => false,
    teamHostBaseDomain: BASE,
    tlsCheckKey: KEY,
  } as never, { fetchImpl: uoaFetch as never, resolveHost: (async () => ['93.184.216.34']) as never })
  return app
}

const tlsCheck = (app: FastifyInstance, domain: string) => app.inject({
  method: 'GET', url: `/api/hosts/tls-check?domain=${encodeURIComponent(domain)}`,
  headers: { 'x-nessie-tls-check-key': KEY },
})

test('no certificate is ever requested for a family: its organisation and team hosts are refused', async () => {
  const app = buildApp()
  assert.equal((await tlsCheck(app, 'acme.nessie.test')).statusCode, 204)
  assert.equal((await tlsCheck(app, 'design.acme.nessie.test')).statusCode, 204)
  const refusedOrg = await tlsCheck(app, 'family-xyz.nessie.test')
  assert.equal(refusedOrg.statusCode, 404)
  assert.equal(refusedOrg.body, '')
  assert.equal((await tlsCheck(app, 'home.family-xyz.nessie.test')).statusCode, 404)
  // The family address itself is a product host, never a tenant.
  assert.equal((await tlsCheck(app, 'family.nessie.test')).statusCode, 404)
  await app.close()
})

test('a family’s generated address resolves to nothing, and the family host says where its app lives', async () => {
  const app = buildApp()
  const resolve = async (host: string) =>
    ((await app.inject({ method: 'GET', url: `/api/hosts/resolve?host=${host}` })).json() as {
      data: Record<string, unknown>
    }).data
  assert.equal((await resolve('acme.nessie.test')).kind, 'organisation')
  assert.deepEqual(await resolve('family-xyz.nessie.test'), { kind: null })
  assert.deepEqual(await resolve('home.family-xyz.nessie.test'), { kind: null })
  assert.deepEqual(await resolve('family.nessie.test'), {
    kind: null, teamHostBaseDomain: BASE, signInOrigin: FAMILY, interfaceApp: { interface: 'family', basePath: '/app' },
  })
  // A look-alike of the family host is an ordinary host, with no app folder.
  const nearMiss = await resolve('evil-family.nessie.test')
  assert.equal(nearMiss.interfaceApp, undefined)
  await app.close()
})
