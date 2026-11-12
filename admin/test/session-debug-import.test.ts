import assert from 'node:assert/strict'
import test from 'node:test'
import { parseSessionDebugImport } from '../src/lib/session-debug-import'

const token = 'a'.repeat(43)
test('accepts a bare one-off code and the exact app JSON', () => {
  assert.deepEqual(parseSessionDebugImport(token, 'https://app.nessie.test'), { token })
  assert.deepEqual(parseSessionDebugImport(JSON.stringify({ url: 'https://app.nessie.test', token }),
    'https://app.nessie.test'), { token })
})

test('accepts an opaque configured grant through both existing paste forms', () => {
  const token = `nessie-login-v1.${'a'.repeat(3000)}`
  assert.deepEqual(parseSessionDebugImport(` ${token}\n`, 'https://app.nessie.test'), { token })
  assert.deepEqual(parseSessionDebugImport(JSON.stringify({ url: 'https://app.nessie.test', token }),
    'https://app.nessie.test'), { token })
  for (const invalid of [`nessie-login-v1.${'a'.repeat(4096)}`, 'nessie-login-v1.',
    'nessie-login-v1.ab+c', 'nessie-site-session-v1.abc.def.ghi']) {
    assert.throws(() => parseSessionDebugImport(invalid, 'https://app.nessie.test'))
  }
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
