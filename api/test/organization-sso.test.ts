import Fastify from 'fastify'
import { registerAuthEnterpriseSsoRoutes } from '../src/routes/auth-enterprise-sso.js'
import assert from 'node:assert/strict'
import { generateKeyPairSync } from 'node:crypto'
import test from 'node:test'
import { readOrganizationSsoStatus, createOrganizationSsoManagementContinuation } from '../src/services/organization-sso.js'
import { UoaOrgRequestRejectedError, UoaOrgRequestUnavailableError, type PinnedFetch } from '@nessie/runtime'

const pair = generateKeyPairSync('rsa', { modulusLength: 2048 })
const settings = { authBaseUrl: 'https://auth.example', sourceDomain: 'nessie.example',
  clientSecret: 'isolated-test', configUrl: 'https://nessie.example/config', kid: 'test',
  privateKeyPem: pair.privateKey.export({ format: 'pem', type: 'pkcs1' }).toString() }
const identity = { subject: 'subject', organizationId: 'org-a', teamId: 'team-a', tokenVersion: 4 }
const status = { ok: true, version: 1, client_domain: settings.sourceDomain, org_id: identity.organizationId,
  connections: [{ id: 'connection-a', display_name: 'Work account', protocol: 'oidc', status: 'active' }],
  enforcement: 'off', capabilities: { manage_sso: false }, readiness: { blockers: ['internal-diagnostic'] } }
const depsFor = (payload: unknown) => ({ settings, resolveHost: async () => ['93.184.216.34'],
  fetchImpl: (async (url, init) => {
    assert.equal(url.searchParams.get('domain'), settings.sourceDomain)
    assert.equal(url.searchParams.get('config_url'), settings.configUrl)
    assert.ok(new Headers(init.headers).get('X-UOA-Subject-Assertion'))
    return new Response(JSON.stringify(payload), { status: 200 })
  }) as PinnedFetch })

test('SSO status uses exact live UOA scope and returns product decisions only', async () => {
  const result = await readOrganizationSsoStatus('org-a', identity, depsFor(status))
  assert.deepEqual(result, { version: 1, mode: 'uoa', enforcement: 'off', canManage: false,
    connections: [{ id: 'connection-a', displayName: 'Work account', protocol: 'oidc', status: 'active' }] })
  await assert.rejects(readOrganizationSsoStatus('other', identity, depsFor(status)), UoaOrgRequestRejectedError)
  for (const change of [{ org_id: 'other' }, { client_domain: 'another-product' }]) {
    await assert.rejects(readOrganizationSsoStatus('org-a', identity, depsFor({ ...status, ...change })),
      UoaOrgRequestUnavailableError)
  }
})

test('management continuation pins UOA origin, path, one-use fragment and expiry', async () => {
  const token = 'a'.repeat(43)
  const valid = { ok: true, management_url: `https://auth.example/auth/organisation-access#continuation=${token}`,
    expires_at: new Date(Date.now() + 60_000).toISOString() }
  const result = await createOrganizationSsoManagementContinuation('org-a', identity, depsFor(valid))
  assert.equal(result.managementUrl, valid.management_url)
  for (const management_url of [
    `https://evil.example/auth/organisation-access#continuation=${token}`,
    `https://auth.example/auth/other#continuation=${token}`,
    `https://auth.example/auth/organisation-access?redirect=https://evil.example#continuation=${token}`,
    `https://auth.example/auth/organisation-access#continuation=${token}&other=1`,
  ]) await assert.rejects(createOrganizationSsoManagementContinuation('org-a', identity,
    depsFor({ ...valid, management_url })), UoaOrgRequestUnavailableError)
  await assert.rejects(createOrganizationSsoManagementContinuation('org-a', identity,
    depsFor({ ...valid, expires_at: new Date(0).toISOString() })), UoaOrgRequestUnavailableError)
})

test('an upstream outage never returns a saved status or a management URL', async () => {
  const deps = { ...depsFor(status), fetchImpl: (async () => new Response('', { status: 503 })) as PinnedFetch }
  await assert.rejects(readOrganizationSsoStatus('org-a', identity, deps), UoaOrgRequestUnavailableError)
})


test('native browser entry uses only configured HTTPS origin and fixed login route', async () => {
  const previous = process.env.NESSIE_ADMIN_PUBLIC_URL
  const previousOrigin = process.env.NESSIE_ADMIN_ORIGIN
  const app = Fastify()
  registerAuthEnterpriseSsoRoutes(app, { config: { mode: 'selfHosted' } } as never)
  try {
    process.env.NESSIE_ADMIN_PUBLIC_URL = 'https://admin.example.test/ignored?destination=attacker'
    const intent = 'a'.repeat(43)
    const result = await app.inject({ method: 'POST', url: '/api/auth/enterprise-sso/browser-entry',
      headers: { host: 'attacker.example' }, payload: { ssoIntent: intent } })
    assert.equal(result.statusCode, 200)
    assert.equal(result.json().data.browserSignInUrl, `https://admin.example.test/login?sso_intent=${intent}`)
    assert.equal(result.headers['cache-control'], 'no-store')
    const extra = await app.inject({ method: 'POST', url: '/api/auth/enterprise-sso/browser-entry',
      payload: { ssoIntent: intent, returnUrl: 'https://attacker.example' } })
    assert.equal(extra.statusCode, 400)
    for (const value of ['http://admin.example.test', 'javascript:alert(1)', '']) {
      process.env.NESSIE_ADMIN_PUBLIC_URL = value
      const refused = await app.inject({ method: 'POST', url: '/api/auth/enterprise-sso/browser-entry',
        payload: { ssoIntent: intent } })
      assert.equal(refused.statusCode, 503)
    }
    delete process.env.NESSIE_ADMIN_PUBLIC_URL
    delete process.env.NESSIE_ADMIN_ORIGIN
    const missing = await app.inject({ method: 'POST', url: '/api/auth/enterprise-sso/browser-entry',
      payload: { ssoIntent: intent } })
    assert.equal(missing.statusCode, 503)
  } finally {
    await app.close()
    if (previous === undefined) delete process.env.NESSIE_ADMIN_PUBLIC_URL
    else process.env.NESSIE_ADMIN_PUBLIC_URL = previous
    if (previousOrigin === undefined) delete process.env.NESSIE_ADMIN_ORIGIN
    else process.env.NESSIE_ADMIN_ORIGIN = previousOrigin
  }
})
