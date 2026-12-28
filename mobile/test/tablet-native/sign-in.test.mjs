import assert from 'node:assert/strict'
import test from 'node:test'
import { mailAccountIds } from '../clients-native/journeys.mjs'
import { cookieOf, native, nativeStatus, renewAfter, signInWithCode, startFixture } from './fixture-server.mjs'
import { FIRST_RUN_TOKEN, SIGN_IN_CODE } from './sign-in.mjs'

test('each renewal brings a new bearer and a credential that works once', { timeout: 30000 }, async t => {
  const origin = await startFixture(t, { ANDROID_CHANNELS_FIXTURE: '1', ANDROID_RESUME_FIXTURE: '1',
    ANDROID_REFRESH_DELAY_MS: '60' })
  const first = await signInWithCode(origin)
  assert.equal(first.status, 200)
  const second = await renewAfter(origin, first)
  assert.equal(second.status, 200)
  assert.equal((await renewAfter(origin, first)).status, 401)
  const third = await renewAfter(origin, second)
  assert.equal(third.status, 200)
  const answers = await Promise.all([first, second, third].map(async response => (await response.json()).data))
  assert.equal(new Set(answers.map(row => row.token)).size, 3)
  assert.equal(new Set(answers.map(row => row.me.context.teamId)).size, 1)
  assert.equal(answers[2].me.context.teamInterface, 'work')
  const state = await (await fetch(origin + '/__tablet-state')).json()
  assert.equal(state.signIns, 1)
  assert.equal(state.rotation, 2)
  assert.deepEqual(state.launchEvents.map(row => row.event), ['refresh', 'rotated', 'refresh', 'refresh', 'rotated'])
  const mail = await fetch(origin + '/api/v1/comms/mail/accounts/gmail/' + mailAccountIds.gmail + '/threads/thread-1',
    { headers: { authorization: 'Bearer ' + answers[2].token } })
  assert.match((await mail.json()).data.messages[0].body, /mailto:proof\+print@studio.invalid/)
})

test('an empty installation makes its first account, then offers a sign-in', async t => {
  const origin = await startFixture(t, { NATIVE_SIGN_IN: 'first-run' })
  const read = async path => (await (await fetch(origin + path)).json()).data
  const person = { displayName: 'Alex Example', email: 'alex@example.com', password: 'made-up-password' }
  const create = bootstrapToken => fetch(origin + '/api/auth/bootstrap', {
    method: 'POST', headers: native, body: JSON.stringify({ bootstrapToken, ...person }),
  })
  assert.deepEqual(await read('/api/auth/providers'), [])
  assert.equal((await read('/api/auth/me')).bootstrapMode, true)
  assert.equal((await create(crypto.randomUUID())).status, 401)
  assert.equal((await create(FIRST_RUN_TOKEN)).status, 201)
  assert.equal((await create(FIRST_RUN_TOKEN)).status, 409)
  assert.equal((await fetch(origin + '/api/auth/me')).status, 401)
  assert.equal((await read('/api/auth/providers')).length, 1)
})

test('signing out ends the bearer and the credential of that account alone', async t => {
  const origin = await startFixture(t)
  const slot = '0123456789abcdef'
  const first = await signInWithCode(origin)
  const second = await fetch(origin + '/api/auth/debug-login/redeem', { method: 'POST',
    headers: { ...native, 'x-nessie-account-slot': slot }, body: JSON.stringify({ token: SIGN_IN_CODE }) })
  const both = { headers: { ...native, cookie: cookieOf(first) + '; ' + cookieOf(second) } }
  const slots = async () => {
    const { data } = await (await fetch(origin + '/api/auth/accounts', both)).json()
    return data.accounts.map(row => row.slot)
  }
  assert.deepEqual(await slots(), [null, slot])
  const { token } = (await first.json()).data
  const accounts = bearer => nativeStatus(origin + '/api/v1/comms/mail/accounts', { authorization: 'Bearer ' + bearer })
  assert.equal(await accounts(token), 200)
  const out = await fetch(origin + '/api/auth/session', {
    method: 'DELETE', headers: { ...native, cookie: cookieOf(first) },
  })
  assert.equal(out.status, 204)
  assert.equal(await accounts(token), 401)
  assert.equal((await renewAfter(origin, first)).status, 401)
  assert.deepEqual(await slots(), [slot])
  assert.equal(await accounts((await second.json()).data.token), 200)
})

test('browser inventory, team and conversation activity recover independently', async t => {
  const origin = await startFixture(t, {
    CLIENTS_NATIVE_FIXTURE: '0', ADMIN_NATIVE_FIXTURE: '1', ADMIN_NATIVE_BROWSER_RECOVERY: '1',
  })
  const { token } = (await (await signInWithCode(origin)).json()).data
  const read = path => fetch(origin + '/api/v1/integrations/kelpie/' + path, {
    headers: { authorization: 'Bearer ' + token },
  })
  for (const path of ['devices', 'jobs', 'jobs?threadId=dddddddd-0000-4000-8000-000000000001']) {
    assert.equal((await read(path)).status, 403)
    const { data } = await (await read(path)).json()
    if (path === 'devices') assert.equal(data[0].label, 'Studio Mac')
    else assert.deepEqual(data, [])
  }
})

test('the installed Admin fixture serves Finance terms after sign-in', async t => {
  const origin = await startFixture(t, { CLIENTS_NATIVE_FIXTURE: '0', ADMIN_NATIVE_FIXTURE: '1' })
  const signIn = await signInWithCode(origin)
  assert.equal(signIn.status, 200)
  const { token } = (await signIn.json()).data
  const terms = await fetch(origin + '/api/v1/finance/terms/status', {
    headers: { authorization: 'Bearer ' + token },
  })
  assert.equal(terms.status, 200)
  const { data } = await terms.json()
  assert.equal(data.accepted, false)
  assert.equal(data.document.version, data.currentVersion)
})

async function pairingRequests(t, recoveryMs = 0) {
  const origin = await startFixture(t, {
    CLIENTS_NATIVE_FIXTURE: '0', ADMIN_NATIVE_FIXTURE: '1', ADMIN_NATIVE_COMPUTER_PAIRING: '1',
    ADMIN_NATIVE_PAIRING_RECOVERY_MS: String(recoveryMs),
  })
  const { token, me } = (await (await signInWithCode(origin)).json()).data
  const { teamId } = me.context
  const request = (path, method = 'GET', body) => fetch(origin + '/api/' + path, {
    method, headers: { authorization: 'Bearer ' + token, 'content-type': 'application/json' },
    body: JSON.stringify(body),
  })
  const connect = () => request('executor-pairing/claim', 'POST', { scope: { kind: 'private' }, teamId })
  return { request, teamId, connect }
}

test('the native pairing fixture can refuse each pending step once, then accept a retry', async t => {
  const { request, connect } = await pairingRequests(t, 1)
  const preview = () => request('executor-pairing/preview', 'POST', {})
  assert.equal((await preview()).status, 503)
  const { data } = await (await preview()).json()
  assert.equal(data.machineName, 'Studio Mac')
  assert.equal((await connect()).status, 503)
  const { data: claim } = await (await connect()).json()
  assert.equal(claim.pairingId, data.pairingId)
  assert.equal(claim.status, 'confirmed')
})

test('a reused computer keeps its admin while the pending person is retried', async t => {
  const { request, teamId, connect } = await pairingRequests(t)
  const { data: claim } = await (await connect()).json()
  const { data: outcome } = await (await request('executor-pairing/' + claim.pairingId + '/outcome')).json()
  const path = 'v1/executors/' + outcome.retainedExecutorId + '/sharing'
  const read = () => request(path + '?teamId=' + encodeURIComponent(teamId))
  const save = change => request(path, 'PUT', { teamId, change })
  assert.equal((await read()).status, 403)
  const { data } = await (await read()).json()
  const team = { kind: 'team', enabled: true }
  const person = { kind: 'person', role: 'use', userId: data.availablePeople[1].userId }
  assert.equal((await save(team)).status, 200)
  assert.equal((await save(person)).status, 403)
  assert.equal((await (await read()).json()).data.everyone, true)
  assert.equal((await save(team)).status, 400)
  assert.equal((await save(person)).status, 200)
  assert.deepEqual((await (await read()).json()).data.people.map(p => p.role), ['admin', 'use'])
})

test('the native T3 fixture includes a timed-out request before the original permission expiry', async t => {
  const origin = await startFixture(t, {
    CLIENTS_NATIVE_FIXTURE: '0', ADMIN_NATIVE_FIXTURE: '1', ADMIN_NATIVE_COMPUTER_RECOVERY: 'execution',
  })
  const { token } = (await (await signInWithCode(origin)).json()).data
  const get = path => fetch(origin + '/api/v1/executors' + path, { headers: { authorization: 'Bearer ' + token } })
  const [row] = (await (await get('?index=1')).json()).data
  assert.equal(row.platformFacts.platform.os, 'windows')
  const query = '?executorId=' + row.id
  assert.deepEqual((await (await get('/t3/execution/issuer-offers' + query)).json()).data, [])
  const path = '/t3/execution/issuer-enrollments'
  const reviews = (await (await get(path + query)).json()).data
  assert.deepEqual(reviews.map(item => item.status), ['active', 'expired', 'revoked', 'pending-human'])
  assert.ok(reviews.every(item => item.descriptor.executorId === row.id))
  for (const item of [reviews[0], reviews[2], reviews[3]]) {
    assert.deepEqual(Object.keys(item.challenge), ['expiresAtMs'])
    assert.ok(item.challenge.expiresAtMs < Date.now())
    assert.ok(Date.parse(item.expiresAt) > Date.now())
    assert.equal(Date.parse(item.expiresAt) - item.challenge.expiresAtMs, 86_400_000 - 300_000)
  }
  assert.equal((await get(path + '?executorId=other')).status, 404)
})

for (const mode of ['unchecked', 'sessions']) {
  test('the installed computer fixture distinguishes unreported and external sessions: ' + mode, async t => {
    const origin = await startFixture(t, {
      CLIENTS_NATIVE_FIXTURE: '0', ADMIN_NATIVE_FIXTURE: '1', ADMIN_NATIVE_COMPUTER_RECOVERY: mode,
    })
    const { token } = (await (await signInWithCode(origin)).json()).data
    const get = path => fetch(origin + '/api/v1/executors' + path, { headers: { authorization: 'Bearer ' + token } })
    const [row] = (await (await get('?index=1')).json()).data
    const access = (await (await get('/' + row.id + '/access')).json()).data
    const bridge = access.localMcp[0]
    assert.equal(bridge.server, 'coding-sessions')
    if (mode === 'unchecked') {
      assert.equal(bridge.codingSessions, undefined)
      return
    }
    const report = (await (await get('/' + row.id + '/coding-sessions')).json()).data
    assert.equal(report.canClose, true)
    assert.deepEqual(report.sessions.map(item => item.origin), [undefined, 'external'])
  })
}

test('the same computer can lose and regain sharing controls across list refreshes', async t => {
  const origin = await startFixture(t, {
    CLIENTS_NATIVE_FIXTURE: '0', ADMIN_NATIVE_FIXTURE: '1', ADMIN_NATIVE_COMPUTER_RECOVERY: 'access',
  })
  const { token, me } = (await (await signInWithCode(origin)).json()).data
  const get = path => fetch(origin + '/api/v1/executors' + path, { headers: { authorization: 'Bearer ' + token } })
  const [row] = (await (await get('?index=1')).json()).data
  assert.equal(row.viewerAccess.kind, 'person')
  const access = () => get('/' + row.id + '/sharing?teamId=' + encodeURIComponent(me.context.teamId))
  assert.equal((await (await access()).json()).data.everyone, false)
  assert.equal((await access()).status, 403)
  assert.equal((await access()).status, 503)
  assert.equal((await (await access()).json()).data.everyone, true)
})

test('native Computer retries return the saved choices after one failed read per tab', async t => {
  const origin = await startFixture(t, {
    CLIENTS_NATIVE_FIXTURE: '0', ADMIN_NATIVE_FIXTURE: '1', ADMIN_NATIVE_COMPUTER_RECOVERY: '1',
  })
  const { token } = (await (await signInWithCode(origin)).json()).data
  const request = (path, body) => fetch(origin + '/api/v1/' + path, {
    headers: { authorization: 'Bearer ' + token, 'content-type': 'application/json' },
    method: body ? 'PUT' : 'GET', body: JSON.stringify(body),
  })
  const read = async path => (await (await request(path)).json()).data
  const [computer] = await read('executors?index=1')
  const grants = 'identity/accounts/computer%3A' + computer.id + '/agents'
  const sharing = 'executors/' + computer.id + '/sharing'
  const [agent] = (await read(grants)).agents
  assert.equal(agent.allowed, false)
  assert.equal((await request(grants + '/' + agent.agentId, { allowed: true })).status, 200)
  assert.equal((await request(grants)).status, 403)
  assert.equal((await read(grants)).agents[0].allowed, true)
  assert.equal((await read(sharing)).everyone, false)
  assert.equal((await request(sharing, { change: { kind: 'team', enabled: true } })).status, 200)
  assert.equal((await request(sharing)).status, 403)
  assert.equal((await read(sharing)).everyone, true)
})

test('native app removal leaves only the refused account for a new confirmation', async t => {
  const origin = await startFixture(t, {
    CLIENTS_NATIVE_FIXTURE: '0', ADMIN_NATIVE_FIXTURE: '1', ADMIN_NATIVE_ACCOUNT_RECOVERY: '1',
  })
  const { token } = (await (await signInWithCode(origin)).json()).data
  const request = (path, method = 'GET') => fetch(origin + '/api/v1/integrations/' + path, {
    method, headers: { authorization: 'Bearer ' + token },
  })
  const read = async () => (await (await request('apps/studio-accounts')).json()).data.connections
  const remove = account => request('app-connections/' + account.id, 'DELETE')
  const [design, studio] = await read()
  assert.equal((await remove(design)).status, 204)
  assert.equal((await remove(studio)).status, 409)
  assert.equal((await remove(design)).status, 404)
  assert.deepEqual(await read(), [studio])
  assert.equal((await remove(studio)).status, 204)
  assert.deepEqual(await read(), [])
})

test('native status plan keeps the remaining days after a failed removal and refresh', async t => {
  const origin = await startFixture(t, {
    CLIENTS_NATIVE_FIXTURE: '0', ADMIN_NATIVE_FIXTURE: '1', ADMIN_NATIVE_STATUS_RECOVERY: '1',
  })
  const { token } = (await (await signInWithCode(origin)).json()).data
  const read = (suffix = '', method = 'GET') => fetch(origin + '/api/v1/identity/statuses' + suffix, {
    method, headers: { authorization: 'Bearer ' + token },
  })
  const [status] = (await (await read()).json()).data
  const remove = day => read('/' + status.id + '/schedules/' + day.id, 'DELETE')
  assert.equal((await remove(status.schedules[0])).status, 200)
  assert.equal((await remove(status.schedules[1])).status, 409)
  assert.equal((await read()).status, 503)
  const [updated] = (await (await read()).json()).data
  assert.deepEqual(updated.schedules.map(day => day.dayOfWeek), [2, 3])
  for (const day of updated.schedules) assert.equal((await remove(day)).status, 200)
  assert.deepEqual((await (await read()).json()).data[0].schedules, [])
})

test('the combined Channels directory shows the same room as the individual read', async t => {
  const origin = await startFixture(t, { ANDROID_CHANNELS_FIXTURE: '1' })
  const { token } = (await (await signInWithCode(origin)).json()).data
  const read = async path => {
    const response = await fetch(origin + '/api/v1/messaging/channels' + path, {
      headers: { authorization: 'Bearer ' + token },
    })
    assert.equal(response.status, 200)
    return (await response.json()).data
  }
  const home = await read('/home')
  assert.equal(home.channels[0].name, 'print-studio')
  assert.deepEqual(home.channels, await read(''))
})
