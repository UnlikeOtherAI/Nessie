import assert from 'node:assert/strict'
import test from 'node:test'
import { requireT3PublicProofTarget, t3EnvironmentEndpoint } from '../src/t3-session/environments/public-url.js'

test('public mounts preserve one prefix and explicit websocket path', () => {
  const endpoint = t3EnvironmentEndpoint('https://api.nessie.test', 'opaque:原文')
  assert.equal(endpoint.httpBaseUrl, 'https://api.nessie.test/t3/environments/opaque%3A%E5%8E%9F%E6%96%87/')
  assert.equal(endpoint.wsBaseUrl, 'wss://api.nessie.test/t3/environments/opaque%3A%E5%8E%9F%E6%96%87/ws')
  assert.equal(endpoint.providerKind, 'manual')
  assert.equal(t3EnvironmentEndpoint('http://127.0.0.1:5454', 'route').wsBaseUrl,
    'ws://127.0.0.1:5454/t3/environments/route/ws')
  for (const origin of ['https://user:pass@api.test', 'http://remote.test', 'file:///tmp',
    'https://api.test/prefix', 'https://api.test?query=1', 'https://api.test#fragment']) {
    assert.throws(() => t3EnvironmentEndpoint(origin, 'route'), { code: 'T3_ENVIRONMENT_PUBLIC_URL_INVALID' })
  }
})

test('proof targets bind the exact public endpoint and method, never proxy paths', () => {
  const input = { publicOrigin: 'https://api.nessie.test', routeKey: 'route', endpoint: 'token' as const,
    publicUrl: 'https://api.nessie.test/t3/environments/route/oauth/token', method: 'POST' }
  requireT3PublicProofTarget(input)
  for (const publicUrl of ['http://localhost/oauth/token', 'https://api.nessie.test/oauth/token',
    `${input.publicUrl}?query=1`, `${input.publicUrl}#fragment`, input.publicUrl.replace('/route/', '/other/')]) {
    assert.throws(() => requireT3PublicProofTarget({ ...input, publicUrl }), { code: 'T3_ENVIRONMENT_PROOF_MISMATCH' })
  }
  assert.throws(() => requireT3PublicProofTarget({ ...input, method: 'GET' }), { code: 'T3_ENVIRONMENT_PROOF_MISMATCH' })
  requireT3PublicProofTarget({ ...input, endpoint: 'websocket', method: 'GET',
    publicUrl: 'https://api.nessie.test/t3/environments/route/ws' })
  assert.throws(() => requireT3PublicProofTarget({ ...input, endpoint: 'websocket', method: 'GET',
    publicUrl: 'wss://api.nessie.test/t3/environments/route/ws' }), { code: 'T3_ENVIRONMENT_PROOF_MISMATCH' })
})
