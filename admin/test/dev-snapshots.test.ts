import assert from 'node:assert/strict'
import test from 'node:test'
import { DEV_CACHE_KEY, devStore } from '../src/lib/dev-snapshots'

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
