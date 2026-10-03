import assert from 'node:assert/strict'
import test from 'node:test'
import { parseSessionDebugImport } from '../src/lib/session-debug-import'

const token = 'debug_abcdefghijklmnopqrstuvwxyz0123456789'
test('accepts a bare one-off code and the exact app JSON', () => {
  assert.deepEqual(parseSessionDebugImport(token, 'https://app.nessie.test'), { token })
  assert.deepEqual(parseSessionDebugImport(JSON.stringify({ url: 'https://app.nessie.test', token }),
    'https://app.nessie.test'), { token })
})
test('refuses session dumps, JWT credentials, foreign origins and URL credentials', () => {
  for (const raw of [JSON.stringify({ tokens: { token } }), 'a.b.c',
    JSON.stringify({ url: 'https://foreign.test', token }),
    JSON.stringify({ url: 'https://user:password@app.nessie.test', token }),
    JSON.stringify({ url: 'https://app.nessie.test?token=secret', token }),
    JSON.stringify({ url: 'https://app.nessie.test', token, cookies: {} }), '', '{']) {
    assert.throws(() => parseSessionDebugImport(raw, 'https://app.nessie.test'))
  }
})
