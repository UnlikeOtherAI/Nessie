import assert from 'node:assert/strict'
import test from 'node:test'
import type { PgListener } from '../src/pg-listener.js'
import { subscribeUoaRealtimeInvalidations } from '../src/realtime-uoa.js'
import { createLiveOrganizationCache, invalidateUoaLiveCaches, liveCacheKey } from '../src/uoa-live-cache.js'

const createCache = () => createLiveOrganizationCache<number>({ copy: value => value,
  maxEntries: 2, maxInFlight: 2, maxWeight: 2, ttlMs: 30_000, weigh: () => 1,
  overloaded: () => new Error('overloaded') })

test('revocation drops existing display reuse and prevents a late read restoring it', async () => {
  const cache = createCache()
  let finish!: (value: number) => void
  const pending = cache.read('person-a', 'org-a', () => new Promise(resolve => { finish = resolve }))
  await Promise.resolve()
  invalidateUoaLiveCaches('org-a')
  assert.equal(await cache.read('person-a', 'org-a', async () => 2), 2)
  finish(1)
  assert.equal(await pending, 1)
  assert.equal(await cache.read('person-a', 'org-a', async () => 3), 2)
  invalidateUoaLiveCaches()
  assert.equal(await cache.read('person-a', 'org-a', async () => 3), 3)
})

test('different captured assurance lineage never shares a profile entry', () => {
  const identity = { subject: 'person', teamId: 'team', tokenVersion: 1 }
  assert.notEqual(liveCacheKey('org', { ...identity, assuranceCredentialId: 'first' }),
    liveCacheKey('org', { ...identity, assuranceCredentialId: 'second' }))
})

test('the worker listener drops the affected organisation and clears missed events after reconnecting', async () => {
  const cache = createCache()
  let receive!: Parameters<PgListener['subscribe']>[1]
  let reconnect!: () => void
  const listener: PgListener = {
    subscribe: (channel, handler, options) => {
      assert.equal(channel, 'realtime')
      receive = handler
      reconnect = options!.onReconnect!
      return () => undefined
    },
    close: async () => undefined,
  }
  subscribeUoaRealtimeInvalidations(listener, 'realtime')
  const read = (organizationId: string, value: number) =>
    cache.read(organizationId, organizationId, async () => value)

  assert.equal(await read('one', 1), 1)
  assert.equal(await read('two', 2), 2)
  receive(JSON.stringify({ kind: 'ws', uoa: { organizationId: null } }))
  receive(JSON.stringify({ kind: 'uoa', uoa: {} }))
  assert.equal(await read('one', 3), 1)
  receive(JSON.stringify({ kind: 'uoa', uoa: { organizationId: 'one' } }))
  assert.equal(await read('one', 3), 3)
  assert.equal(await read('two', 4), 2)
  receive(JSON.stringify({ kind: 'uoa', uoa: { organizationId: null } }))
  assert.equal(await read('two', 4), 4)
  reconnect()
  assert.equal(await read('two', 5), 5)
})
