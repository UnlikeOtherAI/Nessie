import assert from 'node:assert/strict'
import test from 'node:test'
import type { ExecutorSessionCatalog, NativeSessionCatalogRow } from '@nessie/schemas'
import { mergeSessionCatalogPages, sessionCatalogPath } from '../src/lib/session-catalog'

const row = (sessionId: string, source: 'codex' | 'claude' = 'codex'): NativeSessionCatalogRow => ({
  executorId: 'computer', executorLabel: 'Computer', sessionId, source, agent: source,
  title: 'Same title', root: 'same folder', shared: false, status: 'unknown', updatedAt: '2026-11-08T12:00:00Z',
})
const section = (rows: NativeSessionCatalogRow[], nextCursor: string | null = null): ExecutorSessionCatalog['sections'][number] => ({
  source: rows[0]?.source ?? 'codex', availability: 'reported', rows, nextCursor,
})

test('paging retains each application order, equal identities, and the latest continuation', () => {
  const pages: ExecutorSessionCatalog[] = [
    { sections: [section([row('b'), row('a')], 'next'), section([row('b', 'claude')])] },
    { sections: [section([{ ...row('a'), title: 'Updated' }, row('c')])] },
  ]
  const result = mergeSessionCatalogPages(pages)
  assert.deepEqual(result.map(value => value.source), ['codex', 'claude'])
  assert.ok(result[0]?.availability === 'reported')
  assert.deepEqual(result[0].rows.map(value => value.sessionId), ['b', 'a', 'c'])
  assert.equal(result[0].rows[1]?.title, 'Updated')
  assert.equal(result[0].nextCursor, null)
  assert.ok(result[1]?.availability === 'reported')
  assert.equal(result[1].rows[0]?.sessionId, 'b')
})

test('both existing detail doorways preserve source and exact escaped identity', () => {
  const value = { ...row('session/#?'), executorId: 'computer /' }
  assert.equal(sessionCatalogPath(value), '/dev/computer%20%2F/session%2F%23%3F?source=codex')
  assert.equal(sessionCatalogPath(value, 'admin'), '/admin/computers/computer%20%2F/sessions/session%2F%23%3F?source=codex')
})

test('an unavailable source never becomes an empty successful list during pagination', () => {
  const result = mergeSessionCatalogPages([{ sections: [
    { source: 't3', availability: 'unavailable', reason: 'required_retained_read_producers' },
    section([row('a')], 'next'),
  ] }, { sections: [section([row('b')])] }])
  assert.deepEqual(result[0], { source: 't3', availability: 'unavailable', reason: 'required_retained_read_producers' })
})
