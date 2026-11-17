import assert from 'node:assert/strict'
import test from 'node:test'
import { QueryClient, QueryObserver } from '@tanstack/react-query'
import { makeMe } from '../e2e/live-entitlements/data'
import { copyShellBootQuery, createShellBootStaging, fetchBootSession, seedShellBoot, seedShellBootRefusal,
  ShellBootUnavailableError } from '../src/facades/auth/shell-boot'
import { ApiClientError, type AuthSessionApi } from '@nessie/client-core'
import { authKeys } from '../src/facades/auth/keys'
import { organizationKeys, themeSettingsKeys } from '../src/facades/organization/keys'
import { billingKeys } from '../src/facades/billing/keys'
import { siteAgentKeys } from '../src/facades/site-agents/keys'
import { tenantHostKeys } from '../src/facades/team/keys'
import { prepareShellBootSession } from '../src/providers/shell-boot-session-api'
import { parseTeamId, type ShellBoot } from '@nessie/schemas'

test('boot seeds the existing facade keys and a new team replaces every projection', () => {
  const previous = Object.getOwnPropertyDescriptor(globalThis, 'window')
  Object.defineProperty(globalThis, 'window', { configurable: true,
    value: { location: { hostname: 'fixture.nessie.works', pathname: '/design/admin/agents' } } })
  const client = new QueryClient()
  try {
    for (const team of ['10000000-0000-4000-8000-000000000001', '10000000-0000-4000-8000-000000000002']) {
      const me = makeMe()
      me.context.teamId = parseTeamId(team)
      const boot: ShellBoot = {
        me, organization: { id: me.context.organizationId, name: team, role: 'owner',
          logoAttachmentId: null, stripImageMetadata: true, nameManagedExternally: false,
          administration: { status: 'allowed' }, theme: null },
        themes: { themes: [], effectiveDefault: 'forest', organizationDefault: null, teamDefault: null,
          canManageOrganization: false, canManageTeam: false },
        billingAccess: null, tenantTeam: { team: { externalOrgId: 'org', externalTeamId: team } },
        siteAgentPilot: { enabled: false, canTeach: false },
      }
      seedShellBoot(client, boot)
      assert.deepEqual(client.getQueryData(authKeys.me), me)
      assert.deepEqual(client.getQueryData(organizationKeys.current), boot.organization)
      assert.deepEqual(client.getQueryData(themeSettingsKeys.scope(me.user.id, me.context.organizationId, team)),
        boot.themes)
      assert.equal(client.getQueryData(billingKeys.access(me.user.id, me.context.organizationId,
        team, me.session.sessionId)), null)
      assert.deepEqual(client.getQueryData(siteAgentKeys.pilot()), boot.siteAgentPilot)
      assert.deepEqual(client.getQueryData(tenantHostKeys.team('fixture.nessie.works', 'design')), boot.tenantTeam)
    }
  } finally {
    client.clear()
    if (previous) Object.defineProperty(globalThis, 'window', previous)
    else Reflect.deleteProperty(globalThis, 'window')
  }
})

test('a seeded payment refusal mounts as the same error without a request, and explicit retry recovers', async () => {
  const client = new QueryClient()
  const key = themeSettingsKeys.scope('person', 'org', 'team')
  const refusal = { status: 402, code: 'BILLING_ACCESS_REQUIRED', message: 'Payment required' }
  seedShellBootRefusal(client, key, refusal)
  let reads = 0
  const observer = new QueryObserver(client, { queryKey: key, retryOnMount: false,
    queryFn: async () => { reads += 1; return 'recovered' } })
  const unsubscribe = observer.subscribe(() => undefined)
  try {
    assert.equal(reads, 0)
    const result = observer.getCurrentResult()
    assert.equal(result.isError, true)
    assert.ok(result.error instanceof ApiClientError)
    assert.equal(result.error.status, 402)
    assert.equal(result.error.code, refusal.code)
    await observer.refetch()
    assert.equal(reads, 1)
    assert.equal(observer.getCurrentResult().data, 'recovered')
  } finally { unsubscribe(); client.clear() }
})

test('boot re-seeds a mounted team client while preserving a newer individual endpoint answer', () => {
  const session = new QueryClient()
  const team = new QueryClient()
  const nextTeam = new QueryClient()
  const key = siteAgentKeys.pilot()
  try {
    session.setQueryData(key, { enabled: false }, { updatedAt: 100 })
    copyShellBootQuery(session, team, key)
    assert.deepEqual(team.getQueryData(key), { enabled: false })
    session.setQueryData(key, { enabled: true }, { updatedAt: 200 })
    copyShellBootQuery(session, team, key)
    assert.deepEqual(team.getQueryData(key), { enabled: true })
    team.setQueryData(key, { enabled: true, canTeach: true }, { updatedAt: 300 })
    copyShellBootQuery(session, team, key)
    assert.deepEqual(team.getQueryData(key), { enabled: true, canTeach: true })
    copyShellBootQuery(session, nextTeam, key)
    assert.deepEqual(nextTeam.getQueryData(key), { enabled: true })
    seedShellBootRefusal(session, key, { status: 402, code: 'BILLING_ACCESS_REQUIRED', message: 'Held' })
    copyShellBootQuery(session, team, key)
    assert.ok(team.getQueryState(key)?.error instanceof ApiClientError)
    assert.deepEqual(team.getQueryData(key), { enabled: true, canTeach: true })
  } finally { session.clear(); team.clear(); nextTeam.clear() }
})

test('a verified handoff leaves without booting the departing document', async () => {
  let reads = 0
  const staging = { read: () => undefined, prepare: async () => {
    reads += 1
    throw new Error('The departing document must not boot')
  } }
  const me = makeMe()
  const payload = { token: 'candidate', me, tenantHandoff: { url: 'https://team.example.test/design' } }
  await prepareShellBootSession(staging, payload)
  assert.equal(reads, 0)
  assert.equal(payload.me, me)
})

test('a generic 500 marks only its facade query failed without starting another request', () => {
  const session = new QueryClient()
  const team = new QueryClient()
  let reads = 0
  const me = makeMe()
  session.setQueryData(authKeys.me, me)
  session.setQueryData(organizationKeys.current, { name: 'Still available' })
  const key = siteAgentKeys.pilot()
  seedShellBootRefusal(session, key, { status: 500, code: 'INTERNAL_ERROR', message: 'An unexpected error occurred' })
  copyShellBootQuery(session, team, key)
  const observer = new QueryObserver(team, { queryKey: key, retryOnMount: false,
    queryFn: async () => { reads += 1; return { enabled: false } } })
  const unsubscribe = observer.subscribe(() => undefined)
  try {
    assert.equal(observer.getCurrentResult().isError, true)
    assert.equal(observer.getCurrentResult().isFetched, true)
    const error = observer.getCurrentResult().error
    assert.ok(error instanceof ApiClientError)
    assert.equal(error.status, 500)
    assert.equal(error.code, 'INTERNAL_ERROR')
    assert.equal(reads, 0)
    assert.equal(session.getQueryState(authKeys.me)?.status, 'success')
    assert.equal(session.getQueryState(organizationKeys.current)?.status, 'success')
  } finally { unsubscribe(); session.clear(); team.clear() }
})

const withBootAnswer = async (answer: () => Promise<Response> | Response, run: () => Promise<void>) => {
  const previousWindow = Object.getOwnPropertyDescriptor(globalThis, 'window')
  const previousFetch = globalThis.fetch
  Object.defineProperty(globalThis, 'window', { configurable: true,
    value: { location: { hostname: 'fixture.nessie.works', pathname: '/design/admin/agents' } } })
  globalThis.fetch = (async () => answer()) as typeof fetch
  try { await run() } finally {
    globalThis.fetch = previousFetch
    if (previousWindow) Object.defineProperty(globalThis, 'window', previousWindow)
    else Reflect.deleteProperty(globalThis, 'window')
  }
}

const sessionApi = (reads: string[]) => ({
  fetchSession: async (token: string | null) => {
    reads.push(String(token))
    return { kind: 'authenticated', me: makeMe() }
  },
}) as unknown as AuthSessionApi

test('when boot cannot answer, the session read it replaced decides', async () => {
  const unavailable: Array<[string, () => Promise<Response> | Response]> = [
    ['an older API instance has no boot route', () => new Response('{"message":"Route not found"}', { status: 404 })],
    ['a gateway fault', () => new Response('<html>Bad gateway</html>', { status: 502 })],
    ['the composite failed', () => Response.json({ error: { code: 'INTERNAL_ERROR' } }, { status: 500 })],
    ['a body this bundle cannot read', () => Response.json({ data: [] })],
    ['the request never arrived', () => Promise.reject(new TypeError('fetch failed'))],
  ]
  for (const [name, answer] of unavailable) {
    await withBootAnswer(answer, async () => {
      const reads: string[] = []
      const snapshot = await fetchBootSession(sessionApi(reads), 'bearer', createShellBootStaging())
      assert.equal(snapshot.kind, 'authenticated', name)
      assert.deepEqual(reads, ['bearer'], name)
    })
  }
})

test('boot keeps its own auth, admission and rate-limit answers', async () => {
  const reads: string[] = []
  await withBootAnswer(() => Response.json({ error: { code: 'TOKEN_EXPIRED' } }, { status: 401 }), async () => {
    assert.deepEqual(await fetchBootSession(sessionApi(reads), 'bearer', createShellBootStaging()),
      { kind: 'unauthenticated', code: 'TOKEN_EXPIRED' })
  })
  await withBootAnswer(() => Response.json({ error: { code: 'RATE_LIMITED' } },
    { status: 429, headers: { 'retry-after': '7' } }), async () => {
    await assert.rejects(fetchBootSession(sessionApi(reads), 'bearer', createShellBootStaging()),
      (error: { status?: number }) => error.status === 429)
  })
  assert.deepEqual(reads, [], 'a refusal boot owns never falls through to a second read')
})

test('a session whose boot cannot answer applies as it arrived, and a real fault still stops it', async () => {
  const me = makeMe()
  const payload = { token: 'candidate', me }
  const unavailable = { read: () => undefined, prepare: async () => {
    throw new ShellBootUnavailableError('Shell boot answered 404', null)
  } }
  await prepareShellBootSession(unavailable, payload)
  assert.equal(payload.me, me)
  const mismatched = { read: () => undefined, prepare: async () => {
    throw new Error('Shell boot does not match the candidate session')
  } }
  await assert.rejects(prepareShellBootSession(mismatched, payload), /does not match/)
})
