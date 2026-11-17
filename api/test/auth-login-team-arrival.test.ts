import assert from 'node:assert/strict'
import test from 'node:test'

import {
  ALICE,
  ORG,
  TEAM,
  buildApp,
  recoveryExchange,
  stubAliceExchange,
  type MutationSpy,
} from './auth-login-team-target-fixture.js'

/**
 * A code UOA delivered to a team's own address is exchanged with that
 * address, and the exchange answers the team it was issued for: the session
 * is already on the team the address names, so the browser needs no handoff
 * and no second question about whose address it is on.
 */

const SLOT = '0123456789abcdef'
const TEAM_HOSTS = { allowedCorsOrigins: new Set(['https://nessie.works']), teamHostBaseDomain: 'nessie.works' }

const exchange = async (input: Parameters<typeof recoveryExchange>[1], teamAddresses = true) => {
  stubAliceExchange()
  // The fixture restores UOA_REDIRECT_URL after each test; the base domain is this file's own.
  const previous = process.env.NESSIE_TEAM_HOST_BASE_DOMAIN
  process.env.UOA_REDIRECT_URL = 'https://nessie.works/login'
  if (teamAddresses) process.env.NESSIE_TEAM_HOST_BASE_DOMAIN = 'nessie.works'
  else delete process.env.NESSIE_TEAM_HOST_BASE_DOMAIN
  const spy: MutationSpy = { calls: [], cookieIssued: false }
  const app = await buildApp(spy, { users: [{ ...ALICE, uoaSub: 'uoa-subject-alice' }], teamHosts: TEAM_HOSTS })
  try {
    return { response: await recoveryExchange(app, { accountSlot: SLOT, ...input }), spy }
  } finally {
    await app.close()
    if (previous === undefined) delete process.env.NESSIE_TEAM_HOST_BASE_DOMAIN
    else process.env.NESSIE_TEAM_HOST_BASE_DOMAIN = previous
  }
}

test('an exchange on a team address answers the team it signed into and no handoff', async () => {
  const { response, spy } = await exchange({ redirectUri: 'https://acme.nessie.works/design/login' })
  assert.equal(response.statusCode, 200, response.body)
  const { data } = response.json()
  assert.ok(data.token)
  assert.equal(spy.cookieIssued, true)
  assert.deepEqual(data.tenantTeam, { externalOrgId: ORG, externalTeamId: TEAM })
  assert.equal(data.tenantTeamPath, '/design')
  assert.equal(data.tenantHandoff, undefined)
})

test('asking for a handoff as well changes nothing: the browser is already on the address', async () => {
  const { response } = await exchange({ redirectUri: 'https://acme.nessie.works/design/login',
    activeTeamHandoff: true })
  assert.equal(response.statusCode, 200, response.body)
  const { data } = response.json()
  assert.equal(data.tenantHandoff, undefined)
  assert.equal(data.tenantTeamPath, '/design')
})

test('an exchange on the registered arrival redirect is an ordinary shared-entry sign-in', async () => {
  const { response } = await exchange({ redirectUri: 'https://nessie.works/login?arrive=team',
    activeTeamHandoff: true })
  assert.equal(response.statusCode, 200, response.body)
  const { data } = response.json()
  assert.equal(data.tenantTeam, undefined)
  assert.equal(new URL(data.tenantHandoff.url).origin, 'https://acme.nessie.works')
})

test('an address the deployment could not have been sent is refused before any session exists', async () => {
  for (const redirectUri of [
    'https://acme.attacker.example/design/login',
    'https://acme.nessie.works/design/channels',
    'https://acme.nessie.works/design/login?next=1',
  ]) {
    const { response, spy } = await exchange({ redirectUri })
    assert.equal(response.statusCode, 401, `${redirectUri}: ${response.body}`)
    assert.equal(spy.cookieIssued, false)
  }
  // Without team addresses a team address is not one this deployment registered.
  const { response, spy } = await exchange({ redirectUri: 'https://acme.nessie.works/design/login' }, false)
  assert.equal(response.statusCode, 401, response.body)
  assert.equal(spy.cookieIssued, false)
})
