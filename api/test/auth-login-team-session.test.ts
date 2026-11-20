import assert from 'node:assert/strict'
import test from 'node:test'

import {
  ORG,
  TEAM,
  aliceBearer,
  buildApp,
  type MutationSpy,
} from './auth-login-team-target-fixture.js'

/**
 * `teamSession: true` on POST /api/auth/session: a team switch with no browser,
 * where UOA issues the target's session from the sign-in the current session
 * holds. It is valid only beside expectedTeam, providerId=uoa and a current
 * Bearer session, never with a code, never for the session's own UOA team, and
 * it needs this request's own refresh cookie. Every refusal here happens before
 * any upstream call, local write or Set-Cookie.
 */

const send = async (app: Awaited<ReturnType<typeof buildApp>>, body: Record<string, unknown>,
  bearer?: string) => app.inject({
  method: 'POST',
  url: '/api/auth/session',
  headers: { 'content-type': 'application/json', ...(bearer ? { authorization: `Bearer ${bearer}` } : {}) },
  payload: JSON.stringify({ providerId: 'uoa', teamSession: true, ...body }),
})

const untouched = (spy: MutationSpy, response: { headers: Record<string, unknown> }) => {
  assert.equal(response.headers['set-cookie'], undefined)
  assert.equal(spy.cookieIssued, false)
  // Proving the bearer user and exact session are still live is the only database traffic.
  assert.deepEqual(spy.calls.filter((call) =>
    call !== 'user.findUnique:id' && call !== 'refreshToken.findFirst'), [])
}

test('teamSession needs an exact target and refuses a code beside it', async () => {
  const spy: MutationSpy = { calls: [], cookieIssued: false }
  const app = await buildApp(spy)
  const bearer = await aliceBearer()
  const noTarget = await send(app, {}, bearer)
  assert.equal(noTarget.statusCode, 401)
  assert.equal(noTarget.json().error.code, 'TEAM_IDENTITY_MISMATCH')
  const withCode = await send(app, { expectedTeam: { organizationId: ORG, teamId: 'another-team' },
    code: 'code-1', codeVerifier: 'verifier-1', redirectUri: 'nessie://auth/callback' }, bearer)
  assert.equal(withCode.statusCode, 401)
  assert.equal(withCode.json().error.code, 'TEAM_IDENTITY_MISMATCH')
  const noBearer = await send(app, { expectedTeam: { organizationId: ORG, teamId: 'another-team' } })
  assert.equal(noBearer.statusCode, 401)
  untouched(spy, noBearer)
})

test('the session’s own UOA team is left to the ordinary switch, which asks UOA nothing', async () => {
  const spy: MutationSpy = { calls: [], cookieIssued: false }
  const app = await buildApp(spy)
  const response = await send(app, { expectedTeam: { organizationId: ORG, teamId: TEAM } }, await aliceBearer())
  assert.equal(response.statusCode, 409)
  assert.equal(response.json().error.code, 'TEAM_SESSION_OWN_TEAM')
  untouched(spy, response)
})

test('without this request’s refresh cookie the sign-in cannot be carried, so it is renewed in the browser', async () => {
  const spy: MutationSpy = { calls: [], cookieIssued: false }
  const app = await buildApp(spy)
  const response = await send(app, { expectedTeam: { organizationId: ORG, teamId: 'another-team' } },
    await aliceBearer())
  assert.equal(response.statusCode, 401)
  assert.equal(response.json().error.code, 'TEAM_SWITCH_REAUTH_REQUIRED')
  untouched(spy, response)
})
