import assert from 'node:assert/strict'
import test from 'node:test'
import { QueryClient } from '@tanstack/react-query'
import { createLiveMeResponseApplier, createSessionQueryBoundary } from '../src/providers/auth-session-query-reset'
import { readCacheScope, projectCachedRead } from '../src/providers/read-cache-policy'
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
      cacheScope: (session) => JSON.stringify(session.user.roleIds),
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
      readCurrentMe: () => current, cacheScope: (me) => readCacheScope('https://app.example', me),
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
      readCurrentMe: () => current, cacheScope: (me) => readCacheScope('https://app.example', me),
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

test('organizationWide membership changes belong to the existing entitlement scope', async () => {
  const current = makeMe('member')
  const next = makeMe('member', true)
  const unspecified = makeMe('member')
  unspecified.memberships![0]!.projects[0]!.teams[0]!.organizationWide = undefined
  assert.equal(readCacheScope('https://app.example', current),
    readCacheScope('https://app.example', unspecified))
  assert.notEqual(readCacheScope('https://app.example', current), readCacheScope('https://app.example', next))
  let resets = 0
  await createSessionQueryBoundary({
    readCurrentMe: () => current, cacheScope: (me) => readCacheScope('https://app.example', me),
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
    queryClient, project: projectCachedRead, storage: () => storage, now: () => now,
  })
  try {
    cache.activate('owner')
    queryClient.setQueryData(projectKeys.all, [project], { updatedAt: now })
    cache.flush()
    assert.ok(storage.getItem(READ_CACHE_KEY)?.includes(project.name))
    cache.activate('reduced-role')
    assert.equal(queryClient.getQueryData(projectKeys.all), undefined)
    cache.flush()
    const snapshot = JSON.parse(storage.getItem(READ_CACHE_KEY) ?? '{}')
    assert.equal(snapshot.scope, 'reduced-role')
    assert.deepEqual(snapshot.entries, [])
  } finally { cache.stop(); queryClient.clear() }
})
