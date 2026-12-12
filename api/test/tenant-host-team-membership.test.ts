import assert from 'node:assert/strict'
import test from 'node:test'
import { buildHostApp, askHost } from './support/tenant-host-live-fixture.js'

test('team disclosure follows current canonical membership, never local rows', async t => {
  for (const held of [true, false]) {
    const { app, calls } = buildHostApp({ teams: held ? ['design'] : [] })
    t.after(() => app.close())
    const response = await askHost(app, 'design.acme.nessie.test')
    assert.equal(response.statusCode, 200)
    assert.deepEqual(response.json().data.team, held ? { externalOrgId: 'org-acme', externalTeamId: 'team-design' } : null)
    assert.equal(calls.filter(path => path === '/org/me').length, 1)
  }
})

test('a denied proof and a missing proof disclose no team; dependency outage remains retryable', async t => {
  for (const options of [{ denied: true }, { uoa: false }, { unavailable: true }]) {
    const { app } = buildHostApp(options)
    t.after(() => app.close())
    const response = await askHost(app, 'design.acme.nessie.test')
    assert.equal(response.statusCode, 'unavailable' in options ? 503 : 200)
    if (!('unavailable' in options)) assert.equal(response.json().data.team, null)
  }
})
