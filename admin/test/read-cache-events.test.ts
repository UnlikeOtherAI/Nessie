import assert from 'node:assert/strict'
import test from 'node:test'
import { QueryClient } from '@tanstack/react-query'
import { agentKeys } from '../src/facades/agents/keys'
import { projectKeys } from '../src/facades/projects/keys'
import { deniedReadFamilies, projectCachedRead } from '../src/providers/read-cache-policy'
import {
  createReadQueryCache, purgeLegacyReadSnapshots, READ_CACHE_KEY, READ_CACHE_MAX_AGE, READ_CACHE_VERSION,
} from '../src/lib/read-query-cache'

const NOW = 1_800_000_000_000
const product = { id: '11111111-1111-4111-8111-111111111111', name: 'Delivery',
  organizationId: '22222222-2222-4222-8222-222222222222', avatarEmoji: null,
  avatarAttachmentId: null, memberCount: 1, createdAt: '2026-10-16T12:00:00.000Z' }
const harness = () => {
  const values = new Map<string, string>()
  let writes = 0
  let now = NOW
  const storage = { getItem: (key: string) => values.get(key) ?? null,
    setItem: (key: string, value: string) => { writes++; values.set(key, value) },
    removeItem: (key: string) => { values.delete(key) } }
  const client = new QueryClient({ defaultOptions: { queries: { retry: false, gcTime: Infinity } } })
  const cache = createReadQueryCache({ queryClient: client, storage: () => storage,
    project: projectCachedRead, deniedFamilies: deniedReadFamilies, now: () => now })
  cache.activate('opaque-authority'); cache.start()
  return { client, cache, values, storage, writes: () => writes, advance: (by: number) => { now += by },
    put: (name = 'Delivery') => client.setQueryData(projectKeys.all, [{ ...product, name }], { updatedAt: now }) }
}

test('1,000 unrelated events and 1,000 unchanged eligible reads write zero snapshot bytes', (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] })
  const h = harness()
  try {
    for (let i = 0; i < 1_000; i++) h.client.setQueryData(['unrelated', i], { content: `private ${i}` })
    t.mock.timers.tick(1_001)
    h.cache.flush()
    assert.equal(h.writes(), 0, 'unrelated events never create an empty file')
    h.put(); h.cache.flush()
    const writes = h.writes()
    const before = h.values.get(READ_CACHE_KEY)
    for (let i = 0; i < 1_000; i++) { h.advance(1); h.put() }
    t.mock.timers.tick(1_001)
    h.cache.flush()
    assert.equal(h.writes(), writes)
    assert.equal(h.values.get(READ_CACHE_KEY), before)
    h.advance(READ_CACHE_MAX_AGE / 2)
    h.put(); h.cache.flush()
    assert.equal(h.writes(), writes + 1, 'an unchanged fresh read renews its age before expiry')
    assert.equal(JSON.parse(h.values.get(READ_CACHE_KEY)!).entries[0].updatedAt, NOW + 1_000 + READ_CACHE_MAX_AGE / 2)
  } finally { h.cache.stop(); h.client.clear() }
})

test('optimistic values stay off disk while a mutation is pending', async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] })
  const h = harness()
  let release!: () => void
  const pending = new Promise<void>((done) => { release = done })
  try {
    h.put(); h.cache.flush()
    const before = h.values.get(READ_CACHE_KEY)
    const mutation = h.client.getMutationCache().build(h.client, { mutationFn: () => pending })
    const execution = mutation.execute(undefined)
    await Promise.resolve()
    h.put('Optimistic product'); h.cache.flush()
    t.mock.timers.tick(1_001)
    assert.equal(h.values.get(READ_CACHE_KEY), before)
    release(); await execution
    h.put('Confirmed product'); h.cache.flush()
    assert(h.values.get(READ_CACHE_KEY)?.includes('Confirmed product'))
    assert(!h.values.get(READ_CACHE_KEY)?.includes('Optimistic product'))
  } finally { release(); h.cache.stop(); h.client.clear() }
})

test('a canonical refusal clears its saved navigation children before another reload', async () => {
  for (const status of [401, 403, 404]) {
    const h = harness()
    const key = agentKeys.menu('visible')
    try {
      h.client.setQueryData(key, [{ id: product.id, name: 'CTO', role: 'Assistant', channelIds: [] }], { updatedAt: NOW })
      h.cache.flush()
      await assert.rejects(h.client.fetchQuery({ queryKey: agentKeys.all,
        queryFn: () => Promise.reject(Object.assign(new Error('Refused'), { status })) }))
      assert.equal(h.client.getQueryData(key), undefined)
      assert(!h.values.get(READ_CACHE_KEY)?.includes('CTO'))
    } finally { h.cache.stop(); h.client.clear() }
  }
})

test('scope replacement cancels old reads and cannot re-save the old generation', async () => {
  const h = harness()
  let release!: (value: typeof product[]) => void
  try {
    h.put(); h.cache.flush()
    await h.client.invalidateQueries({ queryKey: projectKeys.all })
    const pending = h.client.fetchQuery({ queryKey: projectKeys.all,
      queryFn: () => new Promise<typeof product[]>((done) => { release = done }) }).catch(() => undefined)
    h.cache.activate('replacement-authority')
    release([{ ...product, name: 'Late old product' }]); await pending
    h.cache.flush()
    assert.equal(h.client.getQueryData(projectKeys.all), undefined)
    assert(!h.values.get(READ_CACHE_KEY)?.includes('Late old product'))
    h.put('New team product'); h.cache.flush()
    assert(h.values.get(READ_CACHE_KEY)?.includes('replacement-authority'))
  } finally { h.cache.stop(); h.client.clear() }
})

test('denial removes the disk file during a pending mutation, including parameterized parents', async () => {
  for (const status of [401, 403, 404, 500]) {
    const h = harness()
    let release!: () => void
    const barrier = new Promise<void>((done) => { release = done })
    try {
      h.client.setQueryData(agentKeys.menu('visible'), [
        { id: product.id, name: 'CTO', role: 'Assistant', channelIds: [] },
      ], { updatedAt: NOW })
      h.cache.flush()
      const mutation = h.client.getMutationCache().build(h.client, { mutationFn: () => barrier })
      const pending = mutation.execute(undefined)
      await Promise.resolve()
      await assert.rejects(h.client.fetchQuery({ queryKey: [...agentKeys.all, 'list', '{}', null, 'forward', 25],
        queryFn: () => Promise.reject(Object.assign(new Error('Refused'), { status })) }))
      assert.equal(h.values.has(READ_CACHE_KEY), status === 500,
        'known-refused bytes cannot survive until mutation settlement')
      const immediate = new QueryClient()
      const restored = createReadQueryCache({ queryClient: immediate, storage: () => h.storage,
        project: projectCachedRead, deniedFamilies: deniedReadFamilies, now: () => NOW })
      restored.activate('opaque-authority')
      assert.equal(Boolean(immediate.getQueryData(agentKeys.menu('visible'))), status === 500)
      restored.clear(); immediate.clear()
      release(); await pending
    } finally { release(); h.cache.stop(); h.client.clear() }
  }
})

test('old versions never revive, and current files are sanitized synchronously', () => {
  const h = harness()
  h.cache.clear()
  try {
    for (const version of [1, 999, READ_CACHE_VERSION]) {
      const entry = { key: projectKeys.all, data: [{ ...product, owner: { displayName: 'FORBIDDEN_SENTINEL' } }], updatedAt: NOW }
      h.storage.setItem(READ_CACHE_KEY, JSON.stringify({ version, scope: 'opaque-authority', entries: [entry] }))
      h.cache.activate('opaque-authority')
      assert.equal(Boolean(h.client.getQueryData(projectKeys.all)), version === READ_CACHE_VERSION)
      assert(!h.values.get(READ_CACHE_KEY)?.includes('FORBIDDEN_SENTINEL'))
      h.cache.clear(); h.client.clear()
    }
  } finally { h.cache.stop(); h.client.clear() }
})

test('a same-team refusal fences in-flight family reads; an explicit fresh retry can recover', async () => {
  for (const status of [403, 404]) {
    const h = harness()
    const agent = { id: product.id, name: 'Old agent', role: 'Assistant', channelIds: [] }
    let release!: (value: typeof agent[]) => void
    try {
      h.client.setQueryData(agentKeys.menu('all'), [agent], { updatedAt: NOW })
      h.cache.flush()
      const late = h.client.fetchQuery({ queryKey: agentKeys.allScopes,
        queryFn: () => new Promise<typeof agent[]>((done) => { release = done }) }).catch(() => undefined)
      await assert.rejects(h.client.fetchQuery({ queryKey: agentKeys.all,
        queryFn: () => Promise.reject(Object.assign(new Error('Refused'), { status })) }))
      release([agent]); await late
      h.cache.flush()
      assert.equal(h.client.getQueryData(agentKeys.allScopes), undefined)
      assert.equal(h.client.getQueryData(agentKeys.menu('all')), undefined)
      assert(!h.values.get(READ_CACHE_KEY)?.includes('Old agent'))
      const immediate = new QueryClient()
      const cache = createReadQueryCache({ queryClient: immediate, storage: () => h.storage,
        project: projectCachedRead, now: () => NOW })
      cache.activate('opaque-authority')
      assert.equal(immediate.getQueryData(agentKeys.menu('all')), undefined)
      cache.stop(); immediate.clear()
      const retry = await h.client.fetchQuery({ queryKey: agentKeys.allScopes,
        queryFn: async () => [{ ...agent, name: 'Freshly authorized agent' }] })
      h.client.setQueryData(agentKeys.menu('all'), retry, { updatedAt: NOW })
      h.cache.flush()
      assert(h.values.get(READ_CACHE_KEY)?.includes('Freshly authorized agent'))
    } finally { h.cache.stop(); h.client.clear() }
  }
})

test('legacy unscoped and every team file are purged without deleting other local state', () => {
  const values = new Map([
    ['nessie.read-cache.v1', 'FORBIDDEN_SENTINEL'],
    ['nessie.content.v1:team-a:nessie.read-cache.v1', 'FORBIDDEN_SENTINEL'],
    ['nessie.content.v1:team-b:nessie.read-cache.v1', 'FORBIDDEN_SENTINEL'],
    ['nessie.admin.token', 'opaque-session'], ['nessie.draft:one', 'draft words'],
  ])
  purgeLegacyReadSnapshots({ get length() { return values.size },
    key: (index: number) => [...values.keys()][index] ?? null,
    removeItem: (key: string) => { values.delete(key) },
  } as Storage)
  assert.deepEqual([...values.keys()], ['nessie.admin.token', 'nessie.draft:one'])
})
