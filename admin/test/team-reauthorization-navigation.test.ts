import * as Sentry from '@sentry/browser'
import assert from 'node:assert/strict'
import test from 'node:test'

import { startExternalSignIn, startTeamSwitchReauthorization } from '../src/lib/external-auth.js'
import { ExternalAuthLaunchError, externalAuthFailureFields, createExternalAuthAttempt }
  from '../src/lib/external-auth-diagnostics.js'
import { configureTeamPath } from '../src/lib/team-path.js'
import { clearStoredToken, storeToken } from '../src/lib/storage.js'

test('tenant reauthorization carries its intent and stops when its launching account changes', async () => {
  const previousWindow = Object.getOwnPropertyDescriptor(globalThis, 'window')
  const previousStorage = Object.getOwnPropertyDescriptor(globalThis, 'localStorage')
  const previousFetch = globalThis.fetch
  const values = new Map<string, string>()
  const storage = { getItem: (key: string) => values.get(key) ?? null,
    setItem: (key: string, value: string) => { values.set(key, value) },
    removeItem: (key: string) => { values.delete(key) } }
  const navigations: string[] = []
  const requests: string[] = []
  let failure: 'address' | 'handoff' | 'null' | 'source-lost' | null = null
  let current = true
  let retireAt: 'address' | 'handoff' | null = null
  Object.defineProperty(globalThis, 'window', { configurable: true, value: {
    location: { origin: 'https://source.nessie.test', pathname: '/source/channels', search: '',
      href: 'https://source.nessie.test/source/channels', assign: (url: string) => navigations.push(url) },
    sessionStorage: storage,
  } })
  Object.defineProperty(globalThis, 'localStorage', { configurable: true, value: storage })
  configureTeamPath('/source', 'https://nessie.test')
  storeToken('fixture-source-bearer')
  globalThis.fetch = async (input, init) => {
    const url = new URL(String(input), 'https://api.nessie.test')
    requests.push(url.pathname)
    if (url.pathname === '/api/hosts/address') {
      assert.equal(url.searchParams.get('teamId'), 'target')
      if (failure === 'address') return Response.json({ error: { code: 'UOA_AUTHORIZATION_UNAVAILABLE',
        message: 'private upstream details' } }, { status: 503 })
      if (failure === 'null') return Response.json({ data: { url: null } })
      if (failure === 'source-lost') clearStoredToken()
      if (retireAt === 'address') current = false
      return Response.json({ data: { url: 'https://target.nessie.test/design' } })
    }
    assert.equal(url.pathname, '/api/auth/tenant-handoff')
    if (failure === 'handoff') return Response.json({ error: { code: 'UOA_AUTHORIZATION_UNAVAILABLE',
      message: 'private upstream details' } }, { status: 503 })
    assert.equal(JSON.parse(String(init?.body)).targetOrigin, 'https://nessie.test')
    assert.equal(new Headers(init?.headers).get('authorization'), 'Bearer fixture-source-bearer')
    if (retireAt === 'handoff') current = false
    return Response.json({ data: { proof: 'fixture-canonical-handoff' } })
  }
  const launch = () => startTeamSwitchReauthorization({ providerId: 'uoa', sourceUserId: 'source-user',
    targetTeam: { organizationId: 'org', teamId: 'target' }, theme: 'light', isCurrent: () => current })
  try {
    await launch()
    assert.deepEqual(requests, ['/api/hosts/address', '/api/auth/tenant-handoff'])
    assert.equal(navigations.length, 1)
    const entry = new URL(navigations[0]!)
    assert.equal(entry.origin, 'https://nessie.test')
    assert.equal(entry.pathname, '/login')
    assert.equal(entry.searchParams.get('intent'), 'reauthorize-team')
    assert.equal(entry.searchParams.get('return'), 'https://target.nessie.test/design/channels')
    assert.equal(new URLSearchParams(entry.hash.slice(1)).get('nessie-handoff'), 'fixture-canonical-handoff')
    assert.equal(entry.searchParams.has('sourceUserId'), false, 'the source reference is not URL authority')

    for (const stage of ['address', 'handoff', 'null'] as const) {
      failure = stage
      navigations.length = 0
      await assert.rejects(launch(), (error: unknown) => error instanceof ExternalAuthLaunchError
        && error.stage === (stage === 'null' ? 'address' : stage)
        && error.reason === (stage === 'null' ? 'target-unavailable' : 'retry'))
      assert.equal(navigations.length, 0)
    }
    failure = 'handoff'
    await assert.rejects(startExternalSignIn('uoa', 'light'), (error: unknown) =>
      error instanceof Error && !(error instanceof ExternalAuthLaunchError)
        && error.message === 'private upstream details')
    failure = null
    clearStoredToken()
    requests.length = 0
    await assert.rejects(launch(), (error: unknown) => error instanceof ExternalAuthLaunchError
      && error.reason === 'session-required')
    assert.equal(requests.length, 0, 'missing source credential must not launch an unbound canonical entry')
    storeToken('fixture-source-bearer')

    failure = 'source-lost'
    requests.length = 0
    navigations.length = 0
    await assert.rejects(launch(), (error: unknown) => error instanceof ExternalAuthLaunchError
      && error.stage === 'handoff' && error.reason === 'session-required')
    assert.deepEqual(requests, ['/api/hosts/address'])
    assert.equal(navigations.length, 0, 'losing the source during lookup must not use the canonical account')
    storeToken('fixture-source-bearer')
    failure = null

    for (const stage of ['address', 'handoff'] as const) {
      requests.length = 0
      navigations.length = 0
      current = true
      retireAt = stage
      await launch()
      assert.equal(navigations.length, 0, `account replacement during ${stage} cannot navigate`)
      assert.equal(requests.includes('/api/auth/tenant-handoff'), stage === 'handoff',
        'a stale address response cannot mint a handoff from the replacement account')
    }
    requests.length = 0
    await launch()
    assert.equal(requests.length, 0, 'an already retired launch performs no requests')
    await assert.rejects(startExternalSignIn('uoa', 'light', {
      targetTeam: { organizationId: 'org', teamId: 'target' },
    }), (error: unknown) => error instanceof ExternalAuthLaunchError && error.reason === 'session-required')
  } finally {
    clearStoredToken()
    configureTeamPath('')
    globalThis.fetch = previousFetch
    if (previousWindow) Object.defineProperty(globalThis, 'window', previousWindow)
    else Reflect.deleteProperty(globalThis, 'window')
    if (previousStorage) Object.defineProperty(globalThis, 'localStorage', previousStorage)
    else Reflect.deleteProperty(globalThis, 'localStorage')
  }
})


test('launch diagnostics serialize only allowlisted failure fields and retain one terminal result', () => {
  const secret = 'Bearer secret-cookie https://private.example/?token=secret'
  const fields = externalAuthFailureFields({ code: secret, status: 503, message: secret, userId: secret })
  assert.deepEqual(fields, { code: 'UNKNOWN', http_status: 503 })
  assert.equal(JSON.stringify(fields).includes(secret), false)
  assert.deepEqual(externalAuthFailureFields({ code: 'NO_REFRESH_TOKEN', status: Infinity }),
    { code: 'NO_REFRESH_TOKEN' })
  const attempt = createExternalAuthAttempt()
  attempt.stage('handoff')
  const first = attempt.fail({ code: 'NO_REFRESH_TOKEN' })
  assert.equal(first.stage, 'handoff')
  assert.equal(first.reason, 'session-required')
  assert.equal(attempt.fail(new Error(secret)), first)
  assert.equal(JSON.stringify(first).includes(secret), false)
})


test('actual handoff codes distinguish source and target without revoking source authority', () => {
  for (const [code, reason] of [
    ['HANDOFF_SESSION_INVALID', 'session-required'],
    ['AUTH_REQUIRED', 'session-required'],
    ['TEAM_NOT_AVAILABLE', 'target-unavailable'],
    ['TEAM_SWITCH_UNAVAILABLE', 'retry'],
    ['HANDOFF_TARGET_UNAVAILABLE', 'target-unavailable'],
    ['HANDOFF_TARGET_INVALID', 'target-unavailable'],
    ['UOA_AUTHORIZATION_UNAVAILABLE', 'retry'],
  ] as const) {
    const attempt = createExternalAuthAttempt()
    attempt.stage('handoff')
    assert.equal(attempt.fail({ code, status: 401 }).reason, reason)
    assert.equal(externalAuthFailureFields({ code }).code, code)
  }
})

test('terminal capture keeps safe original switch context and timing with one event', async () => {
  const events: Sentry.Event[] = []
  const secret = 'Bearer private-token https://private.example/?cookie=secret'
  Sentry.init({ dsn: 'https://public@example.test/1', defaultIntegrations: [],
    beforeSend: event => { events.push(event); return null } })
  try {
    const successful = createExternalAuthAttempt()
    successful.stage('address')
    successful.stage('handoff')
    assert.equal(events.length, 0, 'stage breadcrumbs are not successful-user events')
    const attempt = createExternalAuthAttempt()
    attempt.observe('switch', { code: 'TEAM_SWITCH_REAUTH_REQUIRED', status: 401, message: secret })
    attempt.stage('handoff')
    attempt.fail({ code: 'HANDOFF_SESSION_INVALID', status: 401, message: secret, userId: secret })
    attempt.fail(new Error(secret))
    createExternalAuthAttempt().fail({ code: 'INTERACTION_REQUIRED' })
    createExternalAuthAttempt().fail(new DOMException('private cancellation', 'AbortError'))
    await Sentry.flush(1000)
    assert.equal(events.length, 1)
    const extra = events[0]!.extra!
    assert.deepEqual(events[0]!.tags, { auth_stage: 'handoff', auth_code: 'HANDOFF_SESSION_INVALID',
      auth_reason: 'session-required' })
    assert.equal(extra.switch_code, 'TEAM_SWITCH_REAUTH_REQUIRED')
    assert.equal(extra.switch_http_status, 401)
    assert.equal(extra.code, 'HANDOFF_SESSION_INVALID')
    assert.equal(extra.source_disposition, 'source-cannot-carry')
    assert.equal(extra.stage, 'handoff')
    assert.ok(typeof extra.elapsed_ms === 'number' && extra.elapsed_ms >= 0)
    assert.equal(typeof extra.attempt_id, 'string')
    assert.equal(JSON.stringify(events).includes(secret), false)
    const expected = new Set(['attempt_id', 'stage', 'elapsed_ms', 'source_disposition', 'code',
      'http_status', 'reason', 'switch_code', 'switch_http_status'])
    assert.ok(Object.keys(extra).every(key => expected.has(key)))
  } finally { await Sentry.close(1000) }
})
