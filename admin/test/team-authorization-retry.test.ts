import assert from 'node:assert/strict'
import test, { afterEach } from 'node:test'
import { AuthSessionApiError, type SessionPayload } from '@nessie/client-core'

import { completeExternalAuthCallback } from '../src/lib/external-auth-completion'
import { beginExternalAuth, clearPendingExternalAuth, clearTeamAuthorizationRetry,
  readPendingExternalAuth } from '../src/lib/pkce'

const intent = { providerId: 'uoa', targetTeam: { organizationId: 'retry-org', teamId: 'retry-team' } }
afterEach(() => { clearPendingExternalAuth(); clearTeamAuthorizationRetry(intent) })

const launch = async (requests: URL[], targetTeam = intent.targetTeam) => {
  await beginExternalAuth({ origin: 'https://nessie.works', providerId: intent.providerId,
    redirectUri: 'https://nessie.works/login', sourceUserId: 'user-a', targetTeam, organizationId: targetTeam.organizationId,
    teamHint: targetTeam.teamId, theme: 'light', returnPath: '/projects/source' })
  assert.ok(requests.length)
  const pending = readPendingExternalAuth()
  assert.ok(pending)
  return pending
}

const complete = (state: string, outcome: 'cancelled' | 'failed' | 'completed', counters: { logins: number; recoveries: number }) =>
  completeExternalAuthCallback({
    envelope: { redirectUri: 'https://nessie.works/login', callback: outcome === 'cancelled'
      ? { kind: 'cancelled', state } : { kind: 'code', code: 'candidate-code', state } },
    login: async () => { counters.logins += 1 },
    addAccount: async () => { counters.logins += 1 },
    recoveryExchange: async (_input, target) => {
      counters.recoveries += 1
      assert.deepEqual(target, intent.targetTeam)
      if (outcome === 'failed') throw new AuthSessionApiError('The account did not match.', 'TEAM_IDENTITY_MISMATCH', 401)
      return { token: 'same-person-target-session', me: {} } as SessionPayload
    },
    waitForSessionReady: async () => 'authenticated',
  })

test('wrong-subject refusal leaves recovery targeted and makes the next explicit retry choose an account', async t => {
  clearTeamAuthorizationRetry(intent)
  const requests: URL[] = []
  t.mock.method(globalThis, 'fetch', async url => {
    requests.push(new URL(String(url)))
    return Response.json({ data: { authorizeUrl: 'https://uoa.example/auth' } })
  })
  const counters = { logins: 0, recoveries: 0 }
  const first = await launch(requests)
  assert.equal(requests[0].searchParams.has('prompt'), false)
  const refused = await complete(first.state, 'failed', counters)
  assert.equal(refused.outcome, 'failed')
  assert.equal(refused.returnPath, '/projects/source')
  assert.equal(requests.length, 1, 'failure does not launch again')
  assert.equal(readPendingExternalAuth(), null)
  const retry = await launch(requests)
  assert.equal(requests[1].searchParams.get('prompt'), 'select_account')
  assert.equal(requests[1].searchParams.get('teamHint'), intent.targetTeam.teamId)
  assert.deepEqual(retry.targetTeam, intent.targetTeam)
  assert.equal(retry.addAccount, undefined)
  assert.equal((await complete(retry.state, 'completed', counters)).outcome, 'completed')
  await launch(requests)
  assert.equal(requests[2].searchParams.has('prompt'), false, 'only accepted exact-target recovery clears the retry')
  assert.deepEqual(counters, { logins: 0, recoveries: 2 })
})

test('cancellation makes no exchange or automatic relaunch and retry requests account selection', async t => {
  clearTeamAuthorizationRetry(intent)
  const requests: URL[] = []
  t.mock.method(globalThis, 'fetch', async url => {
    requests.push(new URL(String(url)))
    return Response.json({ data: { authorizeUrl: 'https://uoa.example/auth' } })
  })
  const counters = { logins: 0, recoveries: 0 }
  const first = await launch(requests)
  const cancelled = await complete(first.state, 'cancelled', counters)
  assert.equal(cancelled.outcome, 'cancelled')
  assert.equal(cancelled.returnPath, '/projects/source')
  assert.deepEqual(counters, { logins: 0, recoveries: 0 })
  assert.equal(requests.length, 1)
  assert.equal(readPendingExternalAuth(), null)
  await launch(requests)
  assert.equal(requests[1].searchParams.get('prompt'), 'select_account')
})

test('a stale callback cannot change the newer recovery or apply its account-selection preference', async t => {
  clearTeamAuthorizationRetry(intent)
  const requests: URL[] = []
  t.mock.method(globalThis, 'fetch', async url => {
    requests.push(new URL(String(url)))
    return Response.json({ data: { authorizeUrl: 'https://uoa.example/auth' } })
  })
  const counters = { logins: 0, recoveries: 0 }
  const pending = await launch(requests)
  const stale = await complete('stale-state', 'failed', counters)
  assert.equal(stale.outcome, 'state-mismatch')
  assert.deepEqual(readPendingExternalAuth(), pending)
  clearPendingExternalAuth()
  await launch(requests)
  assert.equal(requests[1].searchParams.has('prompt'), false)
  assert.deepEqual(counters, { logins: 0, recoveries: 0 })
})

test('a refused team does not add an account-selection step to another healthy target', async t => {
  clearTeamAuthorizationRetry(intent)
  const requests: URL[] = []
  t.mock.method(globalThis, 'fetch', async url => {
    requests.push(new URL(String(url)))
    return Response.json({ data: { authorizeUrl: 'https://uoa.example/auth' } })
  })
  const first = await launch(requests)
  await complete(first.state, 'failed', { logins: 0, recoveries: 0 })
  await launch(requests, { organizationId: 'another-org', teamId: 'another-team' })
  assert.equal(requests[1].searchParams.has('prompt'), false)
  assert.equal(requests[1].searchParams.get('teamHint'), 'another-team')
})
