import test from 'node:test'
import assert from 'node:assert/strict'
import { ExecutorSessionCatalogSchema, ExecutorSessionCatalogQuerySchema, nativeSessionCatalogKey } from '../executor-session-catalog.js'

test('unavailable T3 is distinct from empty and cannot carry fabricated provider rows', () => {
  const section = { source: 't3', availability: 'unavailable', reason: 'required_retained_read_producers' }
  assert.ok(ExecutorSessionCatalogSchema.safeParse({ sections: [section] }).success)
  assert.equal(ExecutorSessionCatalogSchema.safeParse({ sections: [{ ...section, rows: [] }] }).success, false)
  assert.equal(ExecutorSessionCatalogSchema.safeParse({ sections: [{ source: 't3', availability: 'reported', rows: [], nextCursor: null }] }).success, false)
})

test('a catalog continuation names the source and never accepts ambient project narrowing', () => {
  assert.equal(ExecutorSessionCatalogQuerySchema.safeParse({ source: 'all', cursor: 'opaque' }).success, false)
  assert.equal(ExecutorSessionCatalogQuerySchema.safeParse({ source: 'codex', pageSource: 'claude', cursor: 'opaque' }).success, false)
  assert.equal(ExecutorSessionCatalogQuerySchema.safeParse({ source: 'all', projectId: 'ambient' }).success, false)
  assert.ok(ExecutorSessionCatalogQuerySchema.safeParse({ source: 'all', pageSource: 'claude', cursor: 'opaque' }).success)
})

test('equal native IDs do not collapse across applications or computers', () => {
  const row = { source: 'codex' as const, executorId: 'computer-a', sessionId: 'same' }
  assert.notEqual(nativeSessionCatalogKey(row), nativeSessionCatalogKey({ ...row, source: 'claude' }))
  assert.notEqual(nativeSessionCatalogKey(row), nativeSessionCatalogKey({ ...row, executorId: 'computer-b' }))
})
