import assert from 'node:assert/strict'
import { test } from 'node:test'
import { defaultPageSize, readPageSize, validPageSize, writePageSize } from '../src/facades/pagination/page-size-preference'
import { scopedContentStorageKey, teamContentKey, type TeamContentContext } from '../src/lib/team-content-context'

test('display sizes reject invalid or oversized saved and URL values', () => {
  for (const value of [null, undefined, '', ' ', 'Infinity', NaN, 0, -25, 42, 101, 1_000]) {
    assert.equal(validPageSize(value), undefined)
  }
  assert.equal(validPageSize('100'), 100)
  assert.equal(validPageSize(100, 50), undefined)
  assert.equal(defaultPageSize(100, 50), 50)
  assert.equal(defaultPageSize(), 25)
})

test('page-size preferences isolate lists, users, teams and servers; storage failure stays optional', () => {
  const original = Object.getOwnPropertyDescriptor(globalThis, 'window')
  const values = new Map<string, string>()
  const storage = { getItem: (key: string) => values.get(key) ?? null,
    setItem: (key: string, value: string) => { values.set(key, value) } }
  Object.defineProperty(globalThis, 'window', { configurable: true, value: { localStorage: storage } })
  const context = (userId = 'reader', teamId = 'team', apiOrigin = 'https://example.test'): TeamContentContext => ({
    key: teamContentKey({ userId, teamId, apiOrigin, organizationId: 'org' }), generation: 'test',
    signal: new AbortController().signal,
  })
  try {
    const agents = scopedContentStorageKey('page-size:agents', context())
    writePageSize(agents, 100)
    assert.equal(readPageSize(agents), 100)
    assert.equal(readPageSize(agents, 50), undefined)
    for (const key of [scopedContentStorageKey('page-size:computers', context()),
      scopedContentStorageKey('page-size:agents', context('someone-else')),
      scopedContentStorageKey('page-size:agents', context('reader', 'other-team')),
      scopedContentStorageKey('page-size:agents', context('reader', 'team', 'https://other.test')), null]) {
      assert.equal(readPageSize(key), undefined)
    }
    storage.getItem = () => { throw new Error('unavailable') }
    storage.setItem = () => { throw new Error('unavailable') }
    assert.equal(readPageSize(agents), undefined)
    assert.doesNotThrow(() => writePageSize(agents, 50))
  } finally {
    if (original) Object.defineProperty(globalThis, 'window', original)
    else Reflect.deleteProperty(globalThis, 'window')
  }
})
