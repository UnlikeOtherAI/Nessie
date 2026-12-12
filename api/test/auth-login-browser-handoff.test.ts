import assert from 'node:assert/strict'
import test from 'node:test'

import {
  ALICE,
  AUTH_SECRET,
  ORG,
  TEAM,
  buildApp,
  recoveryExchange,
  stubAliceExchange,
  type MutationSpy,
} from './auth-login-team-target-fixture.js'

const { verifySessionToken } = await import('../src/auth/session.js')
const { verifyTenantSessionHandoff } = await import('../src/services/tenant-session-handoff.js')

/**
 * The UOA code exchange answers where the browser goes next when it already
 * knows: `browserHandoff.targetUrl` in, `tenantHandoff.url` out, its proof
 * bound to the exact family this exchange just issued. Every target the
 * exchanged directory does not hold — or that is not a permitted address at
 * all — leaves the field out and the sign-in otherwise unchanged.
 *
 * A browser on the shared entry names no address. `activeTeamHandoff` answers
 * the address of the team the exchange signed it into, with the same proof.
 */

const SLOT = '0123456789abcdef'
const TEAM_HOSTS = { allowedCorsOrigins: new Set(['https://app.nessie.works']), teamHostBaseDomain: 'nessie.works' }

const signIn = async (browserHandoff: unknown, options: {
  activeTeamHandoff?: unknown
  activeTeamId?: string
  teamHosts?: typeof TEAM_HOSTS | null
} = {}) => {
  stubAliceExchange(options.activeTeamId ? { activeTeamId: options.activeTeamId } : undefined)
  const spy: MutationSpy = { calls: [], cookieIssued: false }
  const teamHosts = options.teamHosts === null ? undefined : options.teamHosts ?? TEAM_HOSTS
  const app = await buildApp(spy, { users: [{ ...ALICE, uoaSub: 'uoa-subject-alice' }], ...(teamHosts ? { teamHosts } : {}) })
  try {
    const response = await recoveryExchange(app, { accountSlot: SLOT, browserHandoff,
      activeTeamHandoff: options.activeTeamHandoff })
    assert.equal(response.statusCode, 200, response.body)
    return { data: response.json().data, spy }
  } finally { await app.close() }
}

test('an exchange whose directory holds the named team answers the address with its proof', async () => {
  const { data, spy } = await signIn({ targetUrl: 'https://acme.nessie.works/design/channels#thread-4' })
  const url = new URL(data.tenantHandoff.url)
  assert.equal(`${url.origin}${url.pathname}`, 'https://acme.nessie.works/design/channels')
  const fragment = new URLSearchParams(url.hash.slice(1))
  assert.equal(fragment.get('fragment'), 'thread-4')
  const proof = verifyTenantSessionHandoff(fragment.get('nessie-handoff')!, AUTH_SECRET, url.origin)
  const claims = await verifySessionToken(data.token, AUTH_SECRET)
  assert.ok(proof && claims.ok)
  assert.ok(spy.refreshFamilyId, 'the exchange chose the family it issued')
  assert.equal(proof.familyId, spy.refreshFamilyId)
  assert.equal(proof.sessionId, claims.claims.sid)
  assert.equal(proof.userId, ALICE.id)
  assert.equal(proof.accountSlot, SLOT)
  assert.equal(proof.tokenVersion, claims.claims.tv)
  assert.deepEqual(proof.team, { externalOrgId: ORG, externalTeamId: TEAM })
  assert.equal(proof.teamPath, '/design')
  assert.equal(data.tenantTeam, undefined, 'tenantTeam is answered by the redemption, not the exchange')
})

test('an unheld, foreign or malformed target, or none at all, leaves the sign-in without a handoff', async () => {
  for (const browserHandoff of [
    undefined,
    { targetUrl: 'https://acme.nessie.works/private/channels' },
    { targetUrl: 'https://attacker.example/design/channels' },
    { targetUrl: 'not a url' },
    { targetUrl: 'http://acme.nessie.works/design/channels' },
  ]) {
    const { data } = await signIn(browserHandoff)
    assert.equal(data.tenantHandoff, undefined, JSON.stringify(browserHandoff))
    assert.ok(data.token)
  }
})

test('an exchange that names no address answers the address of the team it signed into', async () => {
  const { data, spy } = await signIn(undefined, { activeTeamHandoff: true })
  const url = new URL(data.tenantHandoff.url)
  assert.equal(`${url.origin}${url.pathname}`, 'https://acme.nessie.works/design/channels')
  const proof = verifyTenantSessionHandoff(new URLSearchParams(url.hash.slice(1)).get('nessie-handoff')!,
    AUTH_SECRET, url.origin)
  const claims = await verifySessionToken(data.token, AUTH_SECRET)
  assert.ok(proof && claims.ok)
  assert.equal(proof.familyId, spy.refreshFamilyId)
  assert.equal(proof.sessionId, claims.claims.sid)
  assert.equal(proof.userId, ALICE.id)
  assert.equal(proof.accountSlot, SLOT)
  assert.equal(proof.tokenVersion, claims.claims.tv)
  assert.deepEqual(proof.team, { externalOrgId: ORG, externalTeamId: TEAM })
  assert.equal(proof.teamPath, '/design')
  assert.equal(data.tenantTeam, undefined, 'tenantTeam is answered by the redemption, not the exchange')
})

test('a named address is never replaced by the active team', async () => {
  // The named address is one the directory does not hold. Asking for the
  // active team as well must not turn that refusal into a different address.
  const { data } = await signIn({ targetUrl: 'https://acme.nessie.works/private/channels' },
    { activeTeamHandoff: true })
  assert.equal(data.tenantHandoff, undefined)
  assert.ok(data.token)
})

test('an active team without an address, or a deployment without team addresses, answers no handoff', async () => {
  const unaddressed = await signIn(undefined, { activeTeamHandoff: true, activeTeamId: 'uoa-team-unaddressed' })
  assert.equal(unaddressed.data.tenantHandoff, undefined)
  assert.ok(unaddressed.data.token)
  const local = await signIn(undefined, { activeTeamHandoff: true, teamHosts: null })
  assert.equal(local.data.tenantHandoff, undefined)
  assert.ok(local.data.token)
})

test('only the literal request asks for the active team', async () => {
  stubAliceExchange()
  const spy: MutationSpy = { calls: [], cookieIssued: false }
  const app = await buildApp(spy, { users: [{ ...ALICE, uoaSub: 'uoa-subject-alice' }], teamHosts: TEAM_HOSTS })
  try {
    const response = await recoveryExchange(app, { accountSlot: SLOT, activeTeamHandoff: 'yes' })
    assert.equal(response.statusCode, 400, response.body)
    assert.equal(spy.cookieIssued, false)
  } finally { await app.close() }
})
