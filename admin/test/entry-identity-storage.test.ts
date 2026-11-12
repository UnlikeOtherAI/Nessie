import assert from 'node:assert/strict'
import test from 'node:test'

import {
  ENTRY_IDENTITY_MAX_AGE_MS, readEntryIdentity, rememberEntryIdentity,
} from '../src/lib/entry-identity-storage.js'
import { clearStoredToken, ENTRY_IDENTITIES_KEY, storeToken } from '../src/lib/storage.js'

/**
 * A storage of this test's own, put in place and taken away inside each case.
 * The unit suite runs every file in one process, so a file-level hook here
 * would swap the storage under every other file's tests as well.
 */
const withStorage = (run: (values: Map<string, string>) => void) => (): void => {
  const values = new Map<string, string>()
  const previous = Object.getOwnPropertyDescriptor(globalThis, 'localStorage')
  Object.defineProperty(globalThis, 'localStorage', {
    configurable: true,
    writable: true,
    value: {
      getItem: (key: string) => values.get(key) ?? null,
      setItem: (key: string, value: string) => { values.set(key, value) },
      removeItem: (key: string) => { values.delete(key) },
    },
  })
  try {
    run(values)
  } finally {
    if (previous) Object.defineProperty(globalThis, 'localStorage', previous)
    else Reflect.deleteProperty(globalThis, 'localStorage')
  }
}

const DESIGN = { origin: 'https://acme.nessie.example', teamPath: '/design' }
const SALES = { origin: 'https://acme.nessie.example', teamPath: '/sales' }
const PICTURE = 'https://images.example/teams/design/avatar?v=3'

test('a team address is remembered by its origin and team path, and no other address reads it', withStorage(() => {
  rememberEntryIdentity(DESIGN, { name: 'Design', imageUrl: PICTURE })
  assert.deepEqual(readEntryIdentity(DESIGN), { name: 'Design', imageUrl: PICTURE })
  assert.equal(readEntryIdentity(SALES), null)
  assert.equal(readEntryIdentity({ ...DESIGN, origin: 'https://other.nessie.example' }), null)
  // A team's own hostname has no path under it.
  const teamHost = { origin: 'https://design.acme.nessie.example', teamPath: '' }
  rememberEntryIdentity(teamHost, { name: 'Design', imageUrl: null })
  assert.deepEqual(readEntryIdentity(teamHost), { name: 'Design', imageUrl: null })
}))

test('a renamed team replaces what was remembered for its address', withStorage((values) => {
  rememberEntryIdentity(DESIGN, { name: 'Design', imageUrl: PICTURE })
  rememberEntryIdentity(DESIGN, { name: 'Product design', imageUrl: null })
  assert.deepEqual(readEntryIdentity(DESIGN), { name: 'Product design', imageUrl: null })
  const stored = JSON.parse(values.get(ENTRY_IDENTITIES_KEY)!) as { entries: unknown[] }
  assert.equal(stored.entries.length, 1)
}))

test('the same answer on the same day is not written again', withStorage((values) => {
  const day = 24 * 60 * 60 * 1000
  rememberEntryIdentity(DESIGN, { name: 'Design', imageUrl: PICTURE }, 1_000_000)
  const first = values.get(ENTRY_IDENTITIES_KEY)
  rememberEntryIdentity(DESIGN, { name: 'Design', imageUrl: PICTURE }, 1_000_000 + day - 1)
  assert.equal(values.get(ENTRY_IDENTITIES_KEY), first)
  rememberEntryIdentity(DESIGN, { name: 'Design', imageUrl: PICTURE }, 1_000_000 + day)
  assert.notEqual(values.get(ENTRY_IDENTITIES_KEY), first, 'a later visit keeps the entry from ageing out')
}))

test('a picture the browser could not load without a credential is dropped, the name is kept', withStorage((values) => {
  for (const imageUrl of ['http://images.example/design.png', 'javascript:alert(1)', '/api/team/avatar',
    'https://user:secret@images.example/design.png', 'data:image/png;base64,AAAA']) {
    values.clear()
    rememberEntryIdentity(DESIGN, { name: 'Design', imageUrl })
    assert.deepEqual(readEntryIdentity(DESIGN), { name: 'Design', imageUrl: null }, imageUrl)
  }
}))

test('an entry without a usable name is never kept', withStorage(() => {
  rememberEntryIdentity(DESIGN, { name: '', imageUrl: PICTURE })
  assert.equal(readEntryIdentity(DESIGN), null)
  rememberEntryIdentity(DESIGN, { name: 'x'.repeat(257), imageUrl: null })
  assert.equal(readEntryIdentity(DESIGN), null)
}))

test('an entry ages out, and one dated in the future is not trusted', withStorage(() => {
  rememberEntryIdentity(DESIGN, { name: 'Design', imageUrl: null }, 5_000)
  assert.deepEqual(readEntryIdentity(DESIGN, 5_000 + ENTRY_IDENTITY_MAX_AGE_MS - 1), { name: 'Design', imageUrl: null })
  assert.equal(readEntryIdentity(DESIGN, 5_000 + ENTRY_IDENTITY_MAX_AGE_MS), null)
  assert.equal(readEntryIdentity(DESIGN, 4_999), null)
}))

test('the store keeps the twenty most recent addresses', withStorage(() => {
  for (let index = 0; index < 25; index += 1) {
    rememberEntryIdentity({ origin: 'https://acme.nessie.example', teamPath: `/team-${index}` },
      { name: `Team ${index}`, imageUrl: null }, 10_000 + index)
  }
  assert.equal(readEntryIdentity({ origin: 'https://acme.nessie.example', teamPath: '/team-4' }, 20_000), null)
  assert.deepEqual(readEntryIdentity({ origin: 'https://acme.nessie.example', teamPath: '/team-5' }, 20_000),
    { name: 'Team 5', imageUrl: null })
}))

test('anything else under the key reads as nothing remembered', withStorage((values) => {
  for (const raw of ['not json', '{"version":2,"entries":[]}', '{"version":1,"entries":[{"origin":"x"}]}', '[]']) {
    values.set(ENTRY_IDENTITIES_KEY, raw)
    assert.equal(readEntryIdentity(DESIGN), null, raw)
  }
}))

test('what an address opened with leaves with the sign-in', withStorage((values) => {
  storeToken('bearer', 'renewable')
  rememberEntryIdentity(DESIGN, { name: 'Design', imageUrl: PICTURE })
  clearStoredToken()
  assert.equal(readEntryIdentity(DESIGN), null)
  assert.equal(values.has(ENTRY_IDENTITIES_KEY), false)
}))
