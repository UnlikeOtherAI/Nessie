import assert from 'node:assert/strict'
import test from 'node:test'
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
