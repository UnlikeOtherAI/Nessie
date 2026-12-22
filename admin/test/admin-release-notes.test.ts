import assert from 'node:assert/strict'
import test from 'node:test'
import { createHash } from 'node:crypto'
import { createReleaseNotesReader, readAdminReleaseHistory } from '../src/lib/admin-release-notes'

const current = 'a'.repeat(64)
const target = 'b'.repeat(64)
const prefix = '/.nessie-native-admin/'
const fixture = () => {
  const files = new Map<string, string>()
  const add = (value: unknown) => {
    const body = JSON.stringify(value)
    const sha256 = createHash('sha256').update(body).digest('hex')
    files.set(prefix + 'objects/' + sha256 + '.json', body)
    return sha256
  }
  const note = (id: string) => ({ id, sha256: add({ schema: 1, audience: 'system', id, date: id.slice(0, 10),
    title: 'English note ' + id, changes: ['Read the change before updating.'] }) })
  const month = (notes: ReturnType<typeof note>[]) => ({ month: '2026-11', sha256: add({ schema: 1, notes }) })
  const catalog = (version: string, months: ReturnType<typeof month>[]) => {
    files.set(prefix + 'notes/' + version + '.json', JSON.stringify({ schema: 1, audience: 'system', version, months }))
  }
  return { files, note, month, catalog }
}
test('release history preserves archive order and rejects invalid or duplicate versions', async () => {
  const saved = globalThis.fetch
  const published = { schema: 1, version: target, releaseVersion: '2.10.0' }
  const earlier = { schema: 1, version: current, releaseVersion: '2.9.0' }
  const releases = [published, earlier]
  let status = 200
  globalThis.fetch = async (input) => {
    assert.equal(input, prefix + 'release-history.json')
    return new Response(JSON.stringify({ schema: 1, releases }), { status })
  }
  try {
    const signal = new AbortController().signal
    assert.deepEqual(await readAdminReleaseHistory(signal), [published, earlier])
    releases.push({ ...earlier, releaseVersion: '1.2.3' })
    await assert.rejects(readAdminReleaseHistory(signal), /Invalid release notes/)
    releases[2] = { schema: 1, version: 'c'.repeat(64), releaseVersion: '02.0.0' }
    await assert.rejects(readAdminReleaseHistory(signal), /Invalid release notes/)
    status = 404
    assert.deepEqual(await readAdminReleaseHistory(signal), [])
  } finally { globalThis.fetch = saved }
})

test('compares PR entries across versions and loads ten bodies at a time', async () => {
  const f = fixture()
  const old = f.note('2026-11-01-already-installed')
  const added = Array.from({ length: 12 }, (_, index) => f.note('2026-11-07-change-' + String(index).padStart(2, '0')))
  f.catalog(current, [f.month([old])])
  f.catalog(target, [f.month([old, ...added])])
  const saved = globalThis.fetch
  const reads: string[] = []
  globalThis.fetch = async (input) => {
    const path = String(input); reads.push(path)
    return new Response(f.files.get(path), { status: f.files.has(path) ? 200 : 404 })
  }
  try {
    const next = createReleaseNotesReader(current, target)
    assert.equal(reads.length, 0, 'constructing a reader does no startup I/O')
    const first = await next(new AbortController().signal)
    assert.equal(first.notes.length, 10); assert.equal(first.hasMore, true)
    assert.equal(first.notes[0]?.id, '2026-11-07-change-11')
    assert(!reads.includes(prefix + 'objects/' + old.sha256 + '.json'))
    const count = reads.length
    const second = await next(new AbortController().signal)
    assert.equal(second.notes.length, 2); assert.equal(second.hasMore, false)
    assert.equal(reads.length - count, 2, 'paging fetches only the next two bodies')
    assert.equal(new Set([...first.notes, ...second.notes].map((note) => note.id)).size, 12)
  } finally { globalThis.fetch = saved }
})
test('a corrupt object or aborted page does not advance the cursor; retry reads the same note', async () => {
  const f = fixture()
  const ref = f.note('2026-11-07-retry')
  f.catalog(target, [f.month([ref])])
  const saved = globalThis.fetch
  let corrupt = true
  globalThis.fetch = async (input) => {
    const path = String(input)
    return new Response(corrupt && path.endsWith(ref.sha256 + '.json') ? '{}' : f.files.get(path),
      { status: f.files.has(path) ? 200 : 404 })
  }
  try {
    const next = createReleaseNotesReader(current, target)
    await assert.rejects(next(new AbortController().signal), /Invalid release notes/)
    corrupt = false
    const aborted = new AbortController(); aborted.abort()
    await assert.rejects(next(aborted.signal))
    const result = await next(new AbortController().signal)
    assert.equal(result.notes[0]?.id, ref.id)
    assert.equal(result.hasMore, false)
  } finally { globalThis.fetch = saved }
})
test('only a missing legacy catalog uses an empty baseline; other baseline failures remain retryable', async () => {
  const saved = globalThis.fetch
  globalThis.fetch = async () => new Response('', { status: 404 })
  try {
    assert.equal((await createReleaseNotesReader(current, target)(new AbortController().signal)).available, false)
    globalThis.fetch = async () => new Response('', { status: 502 })
    await assert.rejects(createReleaseNotesReader(current, target)(new AbortController().signal), /unavailable/)
  } finally { globalThis.fetch = saved }
})
test('identical months are skipped without reading their indexes or note bodies', async () => {
  const f = fixture()
  const months = [f.month([f.note('2026-11-07-same')])]
  f.catalog(current, months); f.catalog(target, months)
  const saved = globalThis.fetch
  const paths: string[] = []
  globalThis.fetch = async (input) => {
    const path = String(input); paths.push(path)
    return new Response(f.files.get(path))
  }
  try {
    const result = await createReleaseNotesReader(current, target)(new AbortController().signal)
    assert.deepEqual(result, { available: true, notes: [], hasMore: false })
    assert.equal(paths.length, 2)
  } finally { globalThis.fetch = saved }
})

test('ten thousand historical PRs load only the newly added note body', async () => {
  const f = fixture()
  const history = Array.from({ length: 10_000 }, (_, index) =>
    f.note('2026-11-01-installed-' + String(index).padStart(5, '0')))
  const added = f.note('2026-11-07-new-change')
  f.catalog(current, [f.month(history)])
  f.catalog(target, [f.month([...history, added])])
  const saved = globalThis.fetch
  const paths: string[] = []
  globalThis.fetch = async (input) => {
    const path = String(input); paths.push(path)
    return new Response(f.files.get(path))
  }
  try {
    const result = await createReleaseNotesReader(current, target)(new AbortController().signal)
    assert.equal(result.notes.length, 1)
    assert.equal(result.notes[0]?.id, added.id)
    assert.equal(paths.length, 5, 'two catalogs, two changed monthly indexes and one new note')
  } finally { globalThis.fetch = saved }
})

test('a cached catalog from before audience review cannot disclose unclassified notes', async () => {
  const saved = globalThis.fetch
  const paths: string[] = []
  globalThis.fetch = async (input) => {
    paths.push(String(input))
    return new Response(JSON.stringify({ schema: 1, version: target, months: [{ month: '2026-11', sha256: current }] }))
  }
  try {
    const result = await createReleaseNotesReader(null, target)(new AbortController().signal)
    assert.deepEqual(result, { available: false, notes: [], hasMore: false })
    assert.equal(paths.length, 1)
  } finally { globalThis.fetch = saved }
})
