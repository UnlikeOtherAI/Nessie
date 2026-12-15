import assert from 'node:assert/strict'
import { afterEach, test } from 'node:test'
import Fastify from 'fastify'

import { CommsConnectionStartRequestSchema, TEAM_INTERFACE_SETTING_KEY } from '@nessie/schemas'

import {
  acceptedReturnUrl,
  consentReturnUrl,
  resolveCommsReturnUrl,
} from '../src/services/comms/return-address.js'
import { sendNativeConsentReturn } from '../src/routes/comms/native-consent-return.js'

/**
 * Where a person lands after a provider's consent screen
 * (docs/standards/setup-flows.md → "Coming back from a consent screen"): only
 * an address of the team's own app, compared by exact origin and the app's
 * folder, never a free URL.
 */

const FAMILY = 'https://family.example.test/app'
const ADMIN = 'https://nessie.example.test'
const saved = { admin: process.env.NESSIE_ADMIN_PUBLIC_URL, family: process.env.NESSIE_FAMILY_ORIGIN }
afterEach(() => {
  process.env.NESSIE_ADMIN_PUBLIC_URL = saved.admin
  process.env.NESSIE_FAMILY_ORIGIN = saved.family
  if (saved.admin === undefined) delete process.env.NESSIE_ADMIN_PUBLIC_URL
  if (saved.family === undefined) delete process.env.NESSIE_FAMILY_ORIGIN
})

test('a return inside the app\'s own folder, on its own origin, is kept', () => {
  for (const returnTo of [
    'https://family.example.test/app',
    'https://family.example.test/app/',
    'https://family.example.test/app/family/setup/email',
    'https://family.example.test/app/family/setup/email?connected=google',
  ]) {
    assert.equal(acceptedReturnUrl(returnTo, [FAMILY]), new URL(returnTo).toString(), returnTo)
  }
  // An origin-only app address takes any path on that origin.
  assert.equal(acceptedReturnUrl('https://nessie.example.test/settings/accounts', [ADMIN]),
    'https://nessie.example.test/settings/accounts')
  // The fragment is never kept.
  assert.equal(acceptedReturnUrl('https://family.example.test/app/family#top', [FAMILY]),
    'https://family.example.test/app/family')
})

test('near misses are refused: another origin, a lookalike host, a sibling folder, a way out of the folder', () => {
  for (const returnTo of [
    'https://evil.example.test/app/family',
    'https://family.example.test.evil.test/app/family',
    'https://evilfamily.example.test/app/family',
    'https://family.example.test@evil.test/app/family',
    'https://user:pass@family.example.test/app/family',
    'http://family.example.test/app/family',
    'https://family.example.test:8443/app/family',
    'https://family.example.test/application',
    'https://family.example.test/apps/family',
    'https://family.example.test/',
    'https://family.example.test/app/../admin',
    'https://family.example.test/app/%2e%2e/admin',
    '//evil.test/app/family',
    '/app/family',
    'javascript:alert(1)',
    'data:text/html,hi',
    'not a url',
  ]) {
    assert.equal(acceptedReturnUrl(returnTo, [FAMILY]), null, returnTo)
  }
})

test('the start request carries the return as a bounded URL, and nothing else new', () => {
  assert.equal(CommsConnectionStartRequestSchema.safeParse({ returnTo: 'https://family.example.test/app/family' }).success, true)
  assert.equal(CommsConnectionStartRequestSchema.safeParse({ returnTo: 'family/setup' }).success, false)
  assert.equal(CommsConnectionStartRequestSchema.safeParse({ returnTo: `https://x.test/${'a'.repeat(2048)}` }).success, false)
  assert.equal(CommsConnectionStartRequestSchema.safeParse({ returnPath: '/family' }).success, false)
})

/** The team's one interface row, as `readTeamInterface` asks for it. */
const db = (teamInterface: 'work' | 'family', externalTeamId: string | null = null) => ({
  scopedSetting: {
    findMany: async ({ where }: { where: { key: string; teamId: { in: string[] } } }) =>
      teamInterface === 'family' && where.key === TEAM_INTERFACE_SETTING_KEY
        ? where.teamId.in.map((teamId) => ({ teamId, value: 'family' })) : [],
  },
  team: {
    findUnique: async ({ where }: { where: { id?: string; externalTeamId?: string } }) =>
      where.id === 'team' || where.externalTeamId === externalTeamId ? { id: 'team', externalTeamId } : null,
  },
}) as unknown as Parameters<typeof resolveCommsReturnUrl>[0]['prisma']

const config = { mode: 'hosted' }

test('a family returns only to the family address; a work team to the admin\'s own', async () => {
  process.env.NESSIE_ADMIN_PUBLIC_URL = ADMIN
  process.env.NESSIE_FAMILY_ORIGIN = 'https://family.example.test'
  const family = { prisma: db('family'), config }
  const work = { prisma: db('work'), config }
  assert.equal(await resolveCommsReturnUrl(family, 'team', `${FAMILY}/family/setup/email`), `${FAMILY}/family/setup/email`)
  assert.equal(await resolveCommsReturnUrl(work, 'team', `${ADMIN}/settings/accounts`), `${ADMIN}/settings/accounts`)
  assert.equal(await resolveCommsReturnUrl(family, 'team', `${ADMIN}/family/setup/email`), null)
  assert.equal(await resolveCommsReturnUrl(work, 'team', `${FAMILY}/family`), null)
  // A deployment with no family address keeps a family on the admin's own address.
  delete process.env.NESSIE_FAMILY_ORIGIN
  assert.equal(await resolveCommsReturnUrl(family, 'team', `${ADMIN}/settings/accounts`), `${ADMIN}/settings/accounts`)
})

test('a hosted return may use the selected work team’s registered path', async (t) => {
  t.mock.property(process, 'env', {
    ...process.env,
    NESSIE_ADMIN_PUBLIC_URL: ADMIN,
    NESSIE_FAMILY_ORIGIN: 'https://family.example.test',
    UOA_DOMAIN: 'nessie.example.test',
    UOA_BASE_URL: 'https://identity.example.test',
    UOA_CONFIG_URL: 'https://nessie.example.test/api/auth/sso/config',
    UOA_JWKS_URL: 'https://identity.example.test/.well-known/jwks.json',
    UOA_REDIRECT_URL: `${ADMIN}/login`,
    UOA_CONFIG_JWT_KID: 'test-key',
    UOA_CONFIG_JWT_PRIVATE_KEY_B64: Buffer.from('test-key').toString('base64'),
    UOA_CLIENT_SECRET: 'test-secret',
  })

  const fetchAddress = t.mock.fn(async (url: URL) => {
    assert.equal(url.pathname, '/domain/teams/uoa-design/address')
    return Response.json({ org_slug: 'acme', team_slug: 'design' })
  })
  const deps = {
    prisma: db('work', 'uoa-design'),
    config,
    teamHostBaseDomain: 'nessie.example.test',
    rosterDeps: { fetchImpl: fetchAddress, resolveHost: async () => ['93.184.216.34'] },
  }
  const path = '/settings/google?reviewChannel=team'
  const sharedReturn = `${ADMIN}${path}`
  assert.equal(await resolveCommsReturnUrl(deps, 'team', sharedReturn), sharedReturn)
  const teamReturn = `https://acme.nessie.example.test/design${path}`
  assert.equal(await resolveCommsReturnUrl({ ...deps, prisma: db('family', 'uoa-design') }, 'team', teamReturn), null)
  assert.equal(await resolveCommsReturnUrl({ ...deps, prisma: db('work') }, 'team', teamReturn), null)
  assert.equal(fetchAddress.mock.callCount(), 0)

  assert.equal(await resolveCommsReturnUrl(deps, 'team', teamReturn), teamReturn)
  assert.equal(fetchAddress.mock.callCount(), 1)
  assert.equal(consentReturnUrl(config, teamReturn, { connected: 'google' }), `${teamReturn}&connected=google`)
  for (const refused of [
    `https://acme.nessie.example.test/general${path}`,
    `https://acme.nessie.example.test/designers${path}`,
    `https://another.nessie.example.test/design${path}`,
    `https://acme.nessie.example.test.evil.test/design${path}`,
  ]) {
    assert.equal(await resolveCommsReturnUrl(deps, 'team', refused), null)
  }
})

test('the callback returns to the kept address with its outcome, else to Settings › Accounts', () => {
  process.env.NESSIE_ADMIN_PUBLIC_URL = ADMIN
  assert.equal(consentReturnUrl({ mode: 'hosted' }, `${FAMILY}/family/setup/email`, { connected: 'google' }),
    `${FAMILY}/family/setup/email?connected=google`)
  assert.equal(consentReturnUrl({ mode: 'hosted' }, `${FAMILY}/family/setup/email?connected=google`, {
    error: 'access_denied', provider: 'google',
  }), `${FAMILY}/family/setup/email?connected=google&error=access_denied&provider=google`)
  assert.equal(consentReturnUrl({ mode: 'hosted' }, null, { connected: 'microsoft' }),
    `${ADMIN}/settings/accounts?connected=microsoft`)
})

test('native consent returns only the correlated result, with a browser fallback on platforms that may require a tap',
  async (t) => {
    const api = Fastify()
    t.after(() => api.close())
    const state = '63dabc22-1111-4333-8999-6247329e8388'
    const webUrl = 'https://app.nessie.works/settings/accounts?error=access_denied&provider=google'
    assert.equal(CommsConnectionStartRequestSchema.safeParse({
      nativeReturn: { app: 'third-party', transport: 'session', state },
    }).success, false)
    api.get('/ios', (_request, reply) => sendNativeConsentReturn(
      reply, { app: 'family', transport: 'session', state }, { connected: 'google' }, webUrl,
    ))
    api.get('/browser', (request, reply) => sendNativeConsentReturn(
      reply, { app: 'nessie', transport: 'browser', state }, { error: 'access_denied', provider: 'google' },
      webUrl, request.headers['accept-language'],
    ))
    const ios = await api.inject('/ios')
    assert.equal(ios.statusCode, 302)
    assert.equal(ios.headers.location, `nessie-family://consent/callback?connected=google&state=${state}`)
    assert.equal(ios.headers['cache-control'], 'no-store')

    const browser = await api.inject({ url: '/browser', headers: { 'accept-language': 'cs-CZ' } })
    assert.equal(browser.statusCode, 200)
    assert.match(browser.body, /Otevřít Nessie/)
    assert.ok(browser.body.includes(`nessie://consent/callback?error=access_denied&amp;provider=google&amp;state=${state}`))
    assert.ok(browser.body.includes(webUrl.replace('&', '&amp;')))
    assert.match(browser.headers['content-security-policy'] ?? '', /script-src 'sha256-/)
  })
