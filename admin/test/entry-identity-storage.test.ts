import assert from 'node:assert/strict'
import test, { afterEach, beforeEach } from 'node:test'

const values = new Map<string, string>()
const storage = {
  getItem: (key: string) => values.get(key) ?? null,
  setItem: (key: string, value: string) => { values.set(key, value) },
  removeItem: (key: string) => { values.delete(key) },
}
const previousStorage = Object.getOwnPropertyDescriptor(globalThis, 'localStorage')

beforeEach(() => {
  values.clear()
  Object.defineProperty(globalThis, 'localStorage', { configurable: true, value: storage, writable: true })
})
afterEach(() => {
  if (previousStorage) Object.defineProperty(globalThis, 'localStorage', previousStorage)
  else Reflect.deleteProperty(globalThis, 'localStorage')
})

const { ENTRY_IDENTITY_MAX_AGE_MS, readEntryIdentity, rememberEntryIdentity }
  = await import('../src/lib/entry-identity-storage.js')
const { clearStoredToken, ENTRY_IDENTITIES_KEY, storeToken } = await import('../src/lib/storage.js')

const DESIGN = { origin: 'https://acme.nessie.example', teamPath: '/design' }
const SALES = { origin: 'https://acme.nessie.example', teamPath: '/sales' }
const PICTURE = 'https://images.example/teams/design/avatar?v=3'

test('a team address is remembered by its origin and team path, and no other address reads it', () => {
  rememberEntryIdentity(DESIGN, { name: 'Design', imageUrl: PICTURE })
  assert.deepEqual(readEntryIdentity(DESIGN), { name: 'Design', imageUrl: PICTURE })
  assert.equal(readEntryIdentity(SALES), null)
  assert.equal(readEntryIdentity({ ...DESIGN, origin: 'https://other.nessie.example' }), null)
  // A team's own hostname has no path under it.
  rememberEntryIdentity({ origin: 'https://design.acme.nessie.example', teamPath: '' }, { name: 'Design', imageUrl: null })
  assert.deepEqual(readEntryIdentity({ origin: 'https://design.acme.nessie.example', teamPath: '' }),
    { name: 'Design', imageUrl: null })
})

test('a renamed team replaces what was remembered for its address', () => {
  rememberEntryIdentity(DESIGN, { name: 'Design', imageUrl: PICTURE })
  rememberEntryIdentity(DESIGN, { name: 'Product design', imageUrl: null })
  assert.deepEqual(readEntryIdentity(DESIGN), { name: 'Product design', imageUrl: null })
  const stored = JSON.parse(values.get(ENTRY_IDENTITIES_KEY)!) as { entries: unknown[] }
  assert.equal(stored.entries.length, 1)
})

test('the same answer on the same day is not written again', () => {
  const day = 24 * 60 * 60 * 1000
  rememberEntryIdentity(DESIGN, { name: 'Design', imageUrl: PICTURE }, 1_000_000)
  const first = values.get(ENTRY_IDENTITIES_KEY)
  rememberEntryIdentity(DESIGN, { name: 'Design', imageUrl: PICTURE }, 1_000_000 + day - 1)
  assert.equal(values.get(ENTRY_IDENTITIES_KEY), first)
  rememberEntryIdentity(DESIGN, { name: 'Design', imageUrl: PICTURE }, 1_000_000 + day)
  assert.notEqual(values.get(ENTRY_IDENTITIES_KEY), first, 'a later visit keeps the entry from ageing out')
})

test('a picture the browser could not load without a credential is dropped, the name is kept', () => {
  for (const imageUrl of ['http://images.example/design.png', 'javascript:alert(1)', '/api/team/avatar',
    'https://user:secret@images.example/design.png', 'data:image/png;base64,AAAA']) {
    values.clear()
    rememberEntryIdentity(DESIGN, { name: 'Design', imageUrl })
    assert.deepEqual(readEntryIdentity(DESIGN), { name: 'Design', imageUrl: null }, imageUrl)
  }
})

test('an entry without a usable name is never kept', () => {
  rememberEntryIdentity(DESIGN, { name: '', imageUrl: PICTURE })
  assert.equal(readEntryIdentity(DESIGN), null)
  rememberEntryIdentity(DESIGN, { name: 'x'.repeat(257), imageUrl: null })
  assert.equal(readEntryIdentity(DESIGN), null)
})

test('an entry ages out, and one dated in the future is not trusted', () => {
  rememberEntryIdentity(DESIGN, { name: 'Design', imageUrl: null }, 5_000)
  assert.deepEqual(readEntryIdentity(DESIGN, 5_000 + ENTRY_IDENTITY_MAX_AGE_MS - 1), { name: 'Design', imageUrl: null })
  assert.equal(readEntryIdentity(DESIGN, 5_000 + ENTRY_IDENTITY_MAX_AGE_MS), null)
  assert.equal(readEntryIdentity(DESIGN, 4_999), null)
})

test('the store keeps the twenty most recent addresses', () => {
  for (let index = 0; index < 25; index += 1) {
    rememberEntryIdentity({ origin: 'https://acme.nessie.example', teamPath: `/team-${index}` },
      { name: `Team ${index}`, imageUrl: null }, 10_000 + index)
  }
  assert.equal(readEntryIdentity({ origin: 'https://acme.nessie.example', teamPath: '/team-4' }, 20_000), null)
  assert.deepEqual(readEntryIdentity({ origin: 'https://acme.nessie.example', teamPath: '/team-5' }, 20_000),
    { name: 'Team 5', imageUrl: null })
})

test('anything else under the key reads as nothing remembered', () => {
  for (const raw of ['not json', '{"version":2,"entries":[]}', '{"version":1,"entries":[{"origin":"x"}]}', '[]']) {
    values.set(ENTRY_IDENTITIES_KEY, raw)
    assert.equal(readEntryIdentity(DESIGN), null, raw)
  }
})

test('what an address opened with leaves with the sign-in', () => {
  storeToken('bearer', 'renewable')
  rememberEntryIdentity(DESIGN, { name: 'Design', imageUrl: PICTURE })
  clearStoredToken()
  assert.equal(readEntryIdentity(DESIGN), null)
  assert.equal(values.has(ENTRY_IDENTITIES_KEY), false)
})
