import assert from 'node:assert/strict'
import test from 'node:test'

import { nativeShellRoutePath } from '../src/lib/native-shell.js'

test('the native shell stays behind the login gate while the session is unavailable', () => {
  assert.equal(nativeShellRoutePath({ pathname: '/', search: '' }, false), '/login')
  assert.equal(nativeShellRoutePath({ pathname: '/channels', search: '?id=example' }, false), '/login')
})

test('the native shell preserves the active auth page and its query string', () => {
  assert.equal(
    nativeShellRoutePath({ pathname: '/bootstrap', search: '?token=example' }, false),
    '/bootstrap?token=example',
  )
  assert.equal(nativeShellRoutePath({ pathname: '/login', search: '?add=1' }, true), '/login?add=1')
})

test('the native shell receives the requested route after session confirmation', () => {
  assert.equal(nativeShellRoutePath({ pathname: '/channels', search: '?id=example' }, true), '/channels?id=example')
})
