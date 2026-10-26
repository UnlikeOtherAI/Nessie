import assert from 'node:assert/strict'
import test from 'node:test'
import { connectReducer, initialConnectState, parseAppConnectResponse } from '../src/facades/apps/connect-flow.js'

test('own-client setup retains the pending account and setup doorway through submit, failure and retry', () => {
  const result = parseAppConnectResponse({ status: 'needs_client', connectionId: 'existing-account',
    redirectUri: 'https://api.example.test/api/mcp/oauth/callback', clientSecretRequired: true })
  assert.ok(result)
  const needed = connectReducer(initialConnectState, { type: 'server_result', result })
  assert.equal(needed.phase, 'needs_client')
  const submitting = connectReducer(needed, { type: 'client_start' })
  assert.equal(submitting.connectionId, 'existing-account')
  const authorizing = connectReducer(submitting, { type: 'server_result', result: { status: 'authorize',
    connectionId: 'existing-account', authorizationUrl: 'https://provider.example/authorize?state=fixture' } })
  const failed = connectReducer(authorizing, { type: 'authorization_reported', ok: false })
  assert.equal(failed.phase, 'error')
  assert.equal(connectReducer(failed, { type: 'edit_client' }).phase, 'needs_client')
  assert.deepEqual(connectReducer(failed, { type: 'start', preserveClient: true }).clientSetup, needed.clientSetup)
  assert.equal(connectReducer(failed, { type: 'reset' }).clientSetup, null)
})

test('a malformed own-client response is never treated as authorization or connection success', () => {
  for (const value of [{}, { redirectUri: 'javascript:bad', clientSecretRequired: true },
    { redirectUri: 'https://api.example.test/callback' }]) {
    assert.equal(parseAppConnectResponse({ status: 'needs_client', connectionId: 'existing', ...value }), null)
  }
})
