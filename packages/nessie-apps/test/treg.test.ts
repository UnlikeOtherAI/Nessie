import assert from 'node:assert/strict'
import test from 'node:test'
import { entryOf } from './definitions.js'

test('Treg accounts use the separate vendor OAuth connector', () => {
  const app = entryOf('treg')
  assert.ok(app.kind === 'connector')
  assert.equal(app.remotes.length, 1)
  const remote = app.remotes[0]!
  assert.equal(remote.transport, 'http')
  assert.equal(remote.url, 'https://treg.to/mcp/')
  assert.equal(remote.auth.method, 'oauth2')
  assert.deepEqual(remote.auth.scopes, ['treg:catalog', 'treg:call', 'treg:read'])
})
