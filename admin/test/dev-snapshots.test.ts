import assert from 'node:assert/strict'
import test from 'node:test'
import { QueryClient } from '@tanstack/react-query'
import { activateTeamContent, readTeamContentContext, retireTeamContent } from '../src/lib/team-content-context'
import { DEV_CACHE_KEY, bindDevSnapshots, devSnapshot, devStore } from '../src/lib/dev-snapshots'

function fixture() {
  const rows = new Map<string, string>()
  let time = 100
  let quota = Infinity
  function open(scope = 'team/a/person') {
    const store = devStore(() => ({
      getItem: key => rows.get(key) ?? null,
      setItem(key, value) {
        if (value.length > quota) throw new Error('Storage full')
        rows.set(key, value)
      },
      removeItem: key => { rows.delete(key) },
    }), () => time)
    store.activate(scope)
    return store
  }
  return { open, rows, tick: (ms: number) => { time += ms }, quota: (limit: number) => { quota = limit } }
}

test('Dev restores the last session and catalog before the next request, without a cross-team read', () => {
  const { open } = fixture()
  const first = open()
  first.save('list', ['one'])
  first.save('one', { cursor: 2 })
  first.save('one', { cursor: 3 })
  first.flush()
  const restored = open()
  assert.deepEqual(restored.read('list'), ['one'])
  assert.deepEqual(restored.read('one'), { cursor: 3 })
  assert.equal(open('team/b/person').read('one'), undefined)
})

test('Dev drops expired or malformed snapshots and cancels delayed writes at logout', () => {
  const { open, tick, rows } = fixture()
  rows.set(DEV_CACHE_KEY, '{')
  const cache = open()
  assert.equal(cache.read('one'), undefined)
  cache.save('one', 42)
  cache.flush()
  tick(86_400_000)
  assert.equal(open().read('one'), undefined)
  cache.save('two', 'draft')
  cache.clear()
  cache.flush()
  assert.equal(rows.size, 0)
})

test('the list of T3 sessions is kept without an age limit', () => {
  const { open, tick } = fixture()
  const cache = open()
  cache.save('sessions', ['one'], true)
  cache.save('other', ['two'])
  cache.flush()
  tick(30 * 86_400_000)
  const restored = open()
  assert.deepEqual(restored.read('sessions'), ['one'])
  assert.equal(restored.read('other'), undefined)
})

test('quota pressure retains recent sessions and forgetting a denied read survives a reload', () => {
  const { open, quota, tick } = fixture()
  const cache = open()
  cache.save('old', 'x'.repeat(500))
  tick(100)
  cache.save('new', { messages: ['hello'] })
  quota(200)
  cache.flush()
  const restart = open()
  assert.equal(restart.read('old'), undefined)
  assert.deepEqual(restart.read('new'), { messages: ['hello'] })
  restart.forget('new')
  assert.equal(open().read('new'), undefined)
})

test('denied reads remove active and saved conversation and transcript data together', async t => {
  const disk = new Map<string, string>()
  Object.defineProperty(globalThis, 'window', { configurable: true, value: { localStorage: {
    getItem: (key: string) => disk.get(key) ?? null,
    setItem: (key: string, value: string) => disk.set(key, value),
    removeItem: (key: string) => disk.delete(key),
  } } })
  activateTeamContent({ apiOrigin: 'https://example.test', userId: 'u', organizationId: 'o', teamId: 't' })
  const client = new QueryClient()
  const store = bindDevSnapshots(client, readTeamContentContext())
  t.after(() => {
    store.clear()
    client.clear()
    retireTeamContent()
    Reflect.deleteProperty(globalThis, 'window')
  })
  store.activate('scope')
  const view = ['executors', 'machine', 'session-view', 'session']
  const transcript = [...view, 'transcript']
  const options = (queryKey: string[]) => ({
    ...devSnapshot(queryKey, { parse: (data: unknown) => String(data) }), queryKey, retry: false,
  })
  for (const queryKey of [view, transcript]) {
    await client.fetchQuery({ ...options(queryKey), queryFn: async () => 'saved' })
    assert.equal(options(queryKey).initialData(), 'saved')
  }
  store.flush()
  await assert.rejects(client.fetchQuery({ ...options(view), queryFn: async () => {
    throw Object.assign(new Error('access lost'), { status: 403 })
  } }))
  for (const queryKey of [view, transcript]) {
    assert.equal(client.getQueryData(queryKey), undefined)
    assert.equal(options(queryKey).initialData(), undefined)
  }
  assert.equal(disk.size, 0)
})
