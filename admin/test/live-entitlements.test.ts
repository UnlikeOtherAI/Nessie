import { sessionEntitlementKey } from '../src/providers/auth-session-query-reset'
import { readCacheScopeForSession } from '../src/providers/read-cache-policy'
import assert from 'node:assert/strict'
import test from 'node:test'
import { QueryClient } from '@tanstack/react-query'
import { parseTeamId } from '@nessie/schemas'
import { createLiveMeResponseApplier, createSessionQueryBoundary } from '../src/providers/auth-session-query-reset'
import { createReadQueryCache, READ_CACHE_KEY } from '../src/lib/read-query-cache'
import { projectKeys } from '../src/facades/projects/keys'
import { makeMe, project } from '../e2e/live-entitlements/data'

test('live /me changes reset entitlements before publication and refuse a response after switching credentials', async () => {
  let current = makeMe()
  let token = 'current-token'
  const events: string[] = []
  let release!: () => void
  const apply = createLiveMeResponseApplier({
    readCurrentMe: () => current,
    readCurrentToken: () => token,
    beforeApply: createSessionQueryBoundary({
      entitlementKey: (session) => JSON.stringify(session.user.roleIds),
      readCurrentMe: () => current,
      resetTenantQueries: async () => {
        events.push('retire')
        await new Promise<void>((resolve) => { release = resolve })
        events.push('clear')
      },
    }).beforeApply,
    commit: (next) => { events.push('commit'); current = next },
  })
  const member = makeMe('member')
  const pending = apply(member)
  assert.deepEqual(events, ['retire'])
  assert.deepEqual(current.user.roleIds, ['owner'])
  release()
  await pending
  assert.deepEqual(events, ['retire', 'clear', 'commit'])
  assert.deepEqual(current.user.roleIds, ['member'])
  const late = apply(makeMe())
  token = 'switched-token'
  release()
  await late
  assert.deepEqual(current.user.roleIds, ['member'])
})

test('unchanged entitlements do not retire content for equal reads or preference echoes', async () => {
  let current = makeMe()
  let resets = 0, commits = 0
  const apply = createLiveMeResponseApplier({
    readCurrentMe: () => current, readCurrentToken: () => 'same-token',
    beforeApply: createSessionQueryBoundary({
      readCurrentMe: () => current, entitlementKey: (me) => sessionEntitlementKey('https://app.example', me),
      resetTenantQueries: async () => { resets += 1 },
    }).beforeApply,
    commit: (next) => { commits += 1; current = next },
  })
  const admitted = current
  await apply(makeMe())
  assert.equal(current, admitted)
  assert.equal(commits, 0)
  await apply({ ...current, user: { ...current.user, preferences: { focusModeEnabled: true } } })
  assert.equal(commits, 1)
  assert.equal(current.user.preferences?.focusModeEnabled, true)
  assert.equal(resets, 0)
})

test('a later live echo wins while an earlier entitlement reset is still waiting', async () => {
  let current = makeMe()
  let release!: () => void
  const commits: string[] = []
  const newest = makeMe()
  const apply = createLiveMeResponseApplier({
    readCurrentMe: () => current, readCurrentToken: () => 'same-token',
    beforeApply: createSessionQueryBoundary({
      readCurrentMe: () => current, entitlementKey: (me) => sessionEntitlementKey('https://app.example', me),
      resetTenantQueries: () => new Promise<void>((done) => { release = done }),
    }).beforeApply,
    commit: (next) => { current = next; commits.push(next.user.roleIds[0]!) },
  })
  const earlier = apply(makeMe('member'))
  const later = apply(newest)
  release()
  await Promise.all([earlier, later])
  assert.equal(current, newest)
  assert.deepEqual(commits, ['owner'])
})

test('a queued old-session echo cannot reset content admitted after switching credentials and team', async () => {
  let current = makeMe(), token = 'old-token'
  let release!: () => void
  let boundaryCalls = 0, resets = 0, commits = 0
  const client = new QueryClient({ defaultOptions: { queries: { gcTime: Infinity } } })
  const boundary = createSessionQueryBoundary({
    readCurrentMe: () => current, entitlementKey: (me) => sessionEntitlementKey('https://app.example', me),
    resetTenantQueries: async () => {
      resets += 1
      client.clear()
      if (resets === 1) await new Promise<void>((done) => { release = done })
    },
  })
  const apply = createLiveMeResponseApplier({
    readCurrentMe: () => current, readCurrentToken: () => token,
    beforeApply: (payload) => { boundaryCalls += 1; return boundary.beforeApply(payload) },
    commit: (next) => { current = next; commits += 1 },
  })
  try {
    const first = apply(makeMe('member'))
    const second = apply(makeMe())
    assert.equal(boundaryCalls, 1, 'the second echo waits behind the first reset')
    const switched = makeMe()
    switched.context.teamId = parseTeamId('10000000-0000-4000-8000-000000000003')
    switched.memberships![0]!.projects[0]!.teams[0]!.teamId = switched.context.teamId
    current = switched; token = 'new-token'
    const admitted = [{ ...project, name: 'Valid new team content' }]
    client.setQueryData(projectKeys.all, admitted)
    release()
    await Promise.all([first, second])
    assert.equal(boundaryCalls, 1, 'stale queued work never enters the new session boundary')
    assert.equal(resets, 1)
    assert.equal(commits, 0)
    assert.equal(current, switched)
    assert.equal(client.getQueryData(projectKeys.all), admitted)
  } finally { client.clear() }
})

test('local entitlement changes reset queries while bound sessions have no disk cache scope', async () => {
  const current = makeMe('member')
  const next = makeMe('member', true)
  const unspecified = makeMe('member')
  unspecified.memberships![0]!.projects[0]!.teams[0]!.organizationWide = undefined
  assert.equal(readCacheScopeForSession('https://app.example', {
    ...current, auth: { ...current.auth, providerId: 'uoa', providerType: 'uoa' },
  }), '')
  assert.equal(sessionEntitlementKey('https://app.example', current),
    sessionEntitlementKey('https://app.example', unspecified))
  assert.notEqual(sessionEntitlementKey('https://app.example', current), sessionEntitlementKey('https://app.example', next))
  let resets = 0
  await createSessionQueryBoundary({
    readCurrentMe: () => current,
    cacheScope: (me) => readCacheScopeForSession('https://app.example', me),
    entitlementKey: (me) => sessionEntitlementKey('https://app.example', me),
    resetTenantQueries: async () => { resets += 1 },
  }).beforeApply({ me: next })
  assert.equal(resets, 1)
})

test('a live cache scope change cannot persist the previous entitlement content under the new scope', () => {
  const now = Date.now(), values = new Map<string, string>()
  const storage = { getItem: (key: string) => values.get(key) ?? null,
    setItem: (key: string, value: string) => { values.set(key, value) },
    removeItem: (key: string) => { values.delete(key) } }
  const queryClient = new QueryClient({ defaultOptions: { queries: { gcTime: Infinity } } })
  const cache = createReadQueryCache({
    queryClient, project: (_key, data) => data, storage: () => storage, now: () => now,
  })
  try {
    cache.activate('owner')
    queryClient.setQueryData(projectKeys.all, [project], { updatedAt: now })
    cache.flush()
    assert.ok(storage.getItem(READ_CACHE_KEY)?.includes(project.name))
    cache.activate('reduced-role')
    assert.equal(queryClient.getQueryData(projectKeys.all), undefined)
    cache.flush()
    assert.equal(storage.getItem(READ_CACHE_KEY), null)
    const entitledProject = { ...project, id: '98434181-1355-4d8d-9a3a-bc7c3346ebdc', name: 'Newly entitled project' }
    queryClient.setQueryData(projectKeys.all, [entitledProject], { updatedAt: now })
    cache.flush()
    const serialized = storage.getItem(READ_CACHE_KEY)
    assert.ok(serialized)
    const snapshot = JSON.parse(serialized)
    assert.equal(snapshot.scope, 'reduced-role')
    assert.equal(snapshot.entries.length, 1)
    assert.deepEqual(snapshot.entries[0].data.map((entry: { id: string }) => entry.id), [entitledProject.id])
    assert.ok(serialized.includes(entitledProject.name))
    assert.ok(!serialized.includes(project.name))
  } finally { cache.stop(); queryClient.clear() }
})
