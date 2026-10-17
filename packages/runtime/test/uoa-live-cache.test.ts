import assert from 'node:assert/strict'
import test from 'node:test'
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
