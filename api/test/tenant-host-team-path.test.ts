import assert from 'node:assert/strict'
import test from 'node:test'
import { registerBillingAccessHook } from '../src/lib/billing-access-hook.js'
import { buildHostApp, askHost } from './support/tenant-host-live-fixture.js'
import { isPathAddressableTeamSlug, tenantTeamPathUrl } from '../src/services/tenant-host-address.js'

test('team paths disclose only live held teams and preserve public path rules', async t => {
  const { app } = buildHostApp()
  t.after(() => app.close())
  assert.deepEqual((await askHost(app, 'acme.nessie.test', 'design')).json().data.team,
    { externalOrgId: 'org-acme', externalTeamId: 'team-design' })
  for (const slug of ['research', 'assets', 'unknown']) {
    assert.equal((await askHost(app, 'acme.nessie.test', slug)).json().data.team, null)
  }
  const address = await app.inject('/api/hosts/address?teamId=team-design&shape=path')
  assert.equal(address.json().data.url, 'https://acme.nessie.test/design')
  for (const slug of ['api', 'assets', 'healthz', 'licenses']) assert.equal(isPathAddressableTeamSlug(slug), false)
  for (const slug of ['projects', 'channels', 'admin', 'settings', 'login']) assert.equal(isPathAddressableTeamSlug(slug), true)
  assert.equal(tenantTeamPathUrl({ baseDomain: 'nessie.test', orgSlug: 'acme', teamSlug: 'assets' }), null)
})

test('address lookup outages stay retryable for team hosts, paths and organisations', async t => {
  const { app } = buildHostApp({ addressUnavailable: true })
  t.after(() => app.close())
  for (const query of ['teamId=team-design', 'teamId=team-design&shape=path', 'orgId=org-acme']) {
    const response = await app.inject(`/api/hosts/address?${query}`)
    assert.equal(response.statusCode, 503, query)
    assert.equal(response.json().error.code, 'UOA_AUTHORIZATION_UNAVAILABLE')
  }
})

test('an unknown address remains a successful empty lookup', async t => {
  const { app } = buildHostApp()
  t.after(() => app.close())
  for (const query of ['teamId=missing', 'teamId=missing&shape=path', 'orgId=missing']) {
    const response = await app.inject(`/api/hosts/address?${query}`)
    assert.equal(response.statusCode, 200)
    assert.deepEqual(response.json().data, { url: null })
  }
})

test('directory outages remain retryable when resolving a team hostname', async t => {
  const { app, calls } = buildHostApp({ unavailable: true })
  t.after(() => app.close())
  const response = await app.inject('/api/hosts/address?teamId=team-design')
  assert.equal(response.statusCode, 503)
  assert.equal(response.json().error.code, 'UOA_AUTHORIZATION_UNAVAILABLE')
  assert.equal(calls.filter(path => path === '/org/me').length, 3)
})


test('a billing hold preserves authenticated address discovery without admitting ordinary work', async t => {
  const { app } = buildHostApp()
  t.after(() => app.close())
  app.addHook('preHandler', async request => {
    request.actorContext = { actor: { actorType: 'user', actorId: 'local-person' },
      tenant: { organizationId: 'local-org', teamId: 'local-design' },
      actionContext: { uoaIdentity: { subject: 'person', organizationId: 'org-acme', teamId: 'team-design' } } } as never
  })
  registerBillingAccessHook(app, {} as never, { readAccess: async () => {
    await new Promise(resolve => setTimeout(resolve, 5))
    return { access: { allowed: false } } as never
  } })
  let worked = false
  app.get('/ordinary-work', async () => { worked = true; return {} })
  assert.equal((await askHost(app, 'acme.nessie.test', 'design')).statusCode, 200)
  assert.equal((await askHost(app, 'acme.nessie.test', 'research')).json().data.team, null)
  assert.equal((await app.inject('/api/hosts/address?teamId=team-design&shape=path')).statusCode, 200)
  assert.equal((await app.inject('/ordinary-work')).statusCode, 402)
  assert.equal(worked, false)
})
