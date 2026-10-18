import assert from 'node:assert/strict'
import test from 'node:test'
import { beginExternalAuth, clearPendingExternalAuth, createMemoryPkceStorage, readPendingExternalAuth } from '../src/pkce.js'

test('organisation sign-in stays bound to the ordinary PKCE state and clears with it', async () => {
  const original = globalThis.fetch
  const storage = createMemoryPkceStorage()
  const intent = 'A'.repeat(43)
  globalThis.fetch = async (input) => {
    const url = new URL(String(input))
    assert.equal(url.pathname, '/api/auth/providers/customer-uoa/authorize')
    assert.equal(url.searchParams.get('ssoIntent'), intent)
    assert.equal(url.searchParams.has('theme'), false)
    assert.equal(readPendingExternalAuth(storage)?.theme, undefined)
    assert.ok(url.searchParams.get('codeChallenge'))
    assert.equal(url.searchParams.get('state'), readPendingExternalAuth(storage)?.state)
    assert.equal(readPendingExternalAuth(storage)?.ssoIntent, intent)
    return Response.json({ data: { authorizeUrl: 'https://authentication.example/auth' } })
  }
  try {
    await beginExternalAuth({ baseUrl: 'https://api.example', providerId: 'customer-uoa',
      redirectUri: 'https://app.example/login', storage, ssoIntent: intent, theme: 'rose' })
    clearPendingExternalAuth(storage)
    assert.equal(readPendingExternalAuth(storage), null)
  } finally { globalThis.fetch = original }
})

test('invalid intents fail before replacing a pending sign-in or making a request', async () => {
  const storage = createMemoryPkceStorage()
  for (const ssoIntent of ['short', 'A'.repeat(129), `https://${'a'.repeat(50)}`, 'A'.repeat(42) + '\n']) {
    await assert.rejects(beginExternalAuth({ baseUrl: 'https://api.example', providerId: 'uoa',
      redirectUri: 'https://app.example/login', storage, ssoIntent }))
    assert.equal(readPendingExternalAuth(storage), null)
  }
  storage.setItem('nessie.pendingExternalAuth', JSON.stringify({ codeVerifier: 'existing-verifier',
    providerId: 'existing-provider', state: 'existing-state' }))
  await assert.rejects(beginExternalAuth({ baseUrl: 'https://api.example', providerId: 'uoa',
    redirectUri: 'https://app.example/login', storage, ssoIntent: 'invalid', replacePendingState: 'existing-state' }))
  assert.equal(readPendingExternalAuth(storage)?.state, 'existing-state')
  storage.setItem('nessie.pendingExternalAuth', JSON.stringify({ codeVerifier: 'verifier', providerId: 'uoa',
    state: 'state', ssoIntent: 'unbounded?' }))
  assert.equal(readPendingExternalAuth(storage), null)
})
