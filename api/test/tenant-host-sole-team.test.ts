import assert from 'node:assert/strict'
import test from 'node:test'
import { buildHostApp, askHost } from './support/tenant-host-live-fixture.js'

test('an organization address names only the caller sole current team', async t => {
  for (const teams of [['design'], ['design', 'research'], []]) {
    const { app } = buildHostApp({ teams })
    t.after(() => app.close())
    const response = await askHost(app, 'acme.nessie.test')
    assert.equal(response.statusCode, 200)
    assert.deepEqual(response.json().data.team, teams.length === 1
      ? { externalOrgId: 'org-acme', externalTeamId: 'team-design' } : null)
    const address = await app.inject('/api/hosts/address?teamId=team-design')
    assert.equal(address.json().data.url, teams.length === 0
      ? null
      : teams.length === 1
        ? 'https://acme.nessie.test' : 'https://design.acme.nessie.test')
  }
})
