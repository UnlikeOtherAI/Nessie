import assert from 'node:assert/strict'
import test from 'node:test'
import { createOrganizationNameReader, ORGANIZATION_NAME_CACHE_LIMIT, ORGANIZATION_NAME_FRESH_MS } from '../src/organization-name.js'

const binding = (id = 'org') => ({ externalOrgId: id, name: 'forbidden mirror' })

test('local names need no UOA request; bound names ignore any mirror', async () => {
  let calls = 0
  const reader = createOrganizationNameReader(async () => { calls++; return 'UOA name' })
  assert.equal(await reader.read({ externalOrgId: null, name: 'Local' }), 'Local')
  assert.equal(calls, 0)
  assert.equal(await reader.read(binding()), 'UOA name')
  assert.equal(calls, 1)
})

test('100 simultaneous and 100 sequential reads cause one request per fresh organisation', async () => {
  let calls = 0
  let time = 0
  const reader = createOrganizationNameReader(async () => { calls++; return 'Live' }, () => time)
  assert.deepEqual(await Promise.all(Array.from({ length: 100 }, () => reader.read(binding()))), Array(100).fill('Live'))
  for (let i = 0; i < 100; i++) await reader.read(binding())
  assert.equal(calls, 1)
  time = ORGANIZATION_NAME_FRESH_MS
  await reader.read(binding())
  assert.equal(calls, 2)
  await reader.read(binding('other'))
  assert.equal(calls, 3)
})

test('an expired value is never served after UOA fails', async () => {
  let time = 0
  const reader = createOrganizationNameReader(async () => { if (time) throw new Error('outage'); return 'Old' }, () => time)
  await reader.read(binding())
  time = ORGANIZATION_NAME_FRESH_MS
  await assert.rejects(reader.read(binding()), /outage/)
})

test('rename invalidation prevents an older in-flight read repopulating the cache', async () => {
  let release!: (value: string) => void
  let calls = 0
  const reader = createOrganizationNameReader(() => {
    calls++
    return calls === 1 ? new Promise<string>((resolve) => { release = resolve }) : Promise.resolve('New')
  })
  const old = reader.read(binding())
  await Promise.resolve()
  reader.invalidate('org')
  assert.equal(await reader.read(binding()), 'New')
  release('Old')
  assert.equal(await old, 'Old')
  assert.equal(await reader.read(binding()), 'New')
  assert.equal(calls, 2)
})

test('least recently used cache entries are evicted at the hard limit', async () => {
  let calls = 0
  const reader = createOrganizationNameReader(async (id) => { calls++; return id })
  for (let i = 0; i <= ORGANIZATION_NAME_CACHE_LIMIT; i++) await reader.read(binding(String(i)))
  await reader.read(binding('0'))
  assert.equal(calls, ORGANIZATION_NAME_CACHE_LIMIT + 2)
})
