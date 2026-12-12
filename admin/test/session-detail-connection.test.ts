import assert from 'node:assert/strict'
import test from 'node:test'
import type {
  ExecutorT3DetailConnectable, ExecutorT3DetailConnected,
} from '@nessie/schemas/t3-session/detail'
import {
  checkSessionDetailResolution, checkT3DetailConnection, t3DetailIdentityKey, t3DetailScopeKey,
} from '../src/facades/executors/t3-session/connection'

// Synthetic decoded values exercise presentation binding, never original-owner or server admission proof.
const environmentId = 'environment:一/%2F' as ExecutorT3DetailConnectable['identity']['environmentId']
const threadId = 'mcp:vlákno/一%2F' as ExecutorT3DetailConnectable['identity']['threadId']
const route = {
  executorId: '7b323c69-b1c5-4afc-8d3d-8ea2d4ee0acb', sessionId: 'a53da143-a17d-42d1-82bc-93421dc861b4',
}
const expected: ExecutorT3DetailConnectable = {
  state: 'connectable',
  identity: { ...route, source: 't3', environmentId, threadId,
    physicalRootKey: 'root:original', captureGeneration: 'capture:7' },
  routeKey: 'route:opaque/一', credentialScope: { kind: 'thread_read', environmentId, threadId },
  authorizationExpiresAt: '2026-11-08T15:00:50.000Z',
}
const origin = 'https://api.nessie.example'
const mounted = `${origin}/t3/environments/${encodeURIComponent(expected.routeKey)}/`
const connected: ExecutorT3DetailConnected = {
  ...expected, state: 'connected', connection: {
    environmentId, credential: 'synthetic-bootstrap', expiresAt: '2026-11-08T15:00:40.000Z',
    endpoint: { providerKind: 'manual', httpBaseUrl: mounted, wsBaseUrl: `${mounted.replace('https:', 'wss:')}ws` },
  },
}
const now = Date.parse('2026-11-08T15:00:00.000Z')

test('a source hint only asserts the canonical UUID resolution', () => {
  assert.equal(checkSessionDetailResolution({ ...route, sourceHint: 't3' }, expected), null)
  assert.equal(checkSessionDetailResolution({ ...route, sourceHint: 'codex' }, expected), 'source_mismatch')
  assert.equal(checkSessionDetailResolution({ ...route, sessionId: 'another' }, expected), 'route_mismatch')
  assert.equal(checkSessionDetailResolution({ ...route, sourceHint: 't3' },
    { state: 'native', identity: { ...route, source: 'codex' } }), 'source_mismatch')
})

test('original opaque IDs, root and capture participate in detail identity', () => {
  const original = t3DetailIdentityKey(expected.identity)
  for (const patch of [
    { executorId: 'other-computer' }, { sessionId: 'other-index-row' },
    { physicalRootKey: 'other-root' }, { captureGeneration: 'capture:8' }, { captureGeneration: null },
  ]) assert.notEqual(t3DetailIdentityKey({ ...expected.identity, ...patch }), original)
  assert.deepEqual(JSON.parse(original), ['t3', route.executorId, route.sessionId,
    environmentId, threadId, 'root:original', 'capture:7'])
})

test('a mounted connection must retain the resolved root, capture, original environment and scope', () => {
  assert.equal(checkT3DetailConnection(expected, connected, origin, now), null)
  assert.equal(checkT3DetailConnection(expected, { ...connected,
    identity: { ...connected.identity, captureGeneration: 'capture:8' } }, origin, now), 'identity_changed')
  assert.equal(checkT3DetailConnection(expected, { ...connected,
    credentialScope: { kind: 'environment_owner', environmentId } }, origin, now), 'scope_mismatch')
  assert.equal(checkT3DetailConnection(expected, { ...connected,
    credentialScope: { kind: 'thread_read', environmentId, threadId: 'other' as typeof threadId } }, origin, now),
  'scope_mismatch')
  assert.equal(checkT3DetailConnection(expected, { ...connected,
    connection: { ...connected.connection, environmentId: 'other' as typeof environmentId } }, origin, now),
  'identity_changed')
})

test('credentials cannot be spent on a root endpoint, other origin, duplicate mount or credential URL', () => {
  for (const httpBaseUrl of [origin, 'https://other.example' + new URL(mounted).pathname,
    mounted + new URL(mounted).pathname, mounted + '?ticket=synthetic', mounted + '#fragment',
    mounted.replace('https://', 'https://user:password@')]) {
    const actual = { ...connected, connection: { ...connected.connection,
      endpoint: { ...connected.connection.endpoint, httpBaseUrl } } }
    assert.equal(checkT3DetailConnection(expected, actual, origin, now), 'endpoint_mismatch')
  }
  assert.equal(checkT3DetailConnection(expected, { ...connected, connection: { ...connected.connection,
    endpoint: { ...connected.connection.endpoint, wsBaseUrl: 'wss://api.nessie.example/ws' } } }, origin, now),
  'endpoint_mismatch')
})

test('expired or overlong credentials fail before bootstrap', () => {
  assert.equal(checkT3DetailConnection(expected, connected, origin, now + 60_000), 'expired')
  for (const expiresAt of ['invalid', '2026-11-08T15:00:00.000Z', '2026-11-08T15:01:00.000Z']) {
    assert.equal(checkT3DetailConnection(expected, { ...connected,
      connection: { ...connected.connection, expiresAt } }, origin, now), 'expired')
  }
  assert.equal(checkT3DetailConnection(expected, { ...connected,
    connection: { ...connected.connection, credential: '' } }, origin, now), 'credential_missing')
})

test('content retirement, capture and scope changes replace the memory-only lifetime key', () => {
  const key = t3DetailScopeKey('content:1', expected)
  assert.notEqual(key, t3DetailScopeKey('content:2', expected))
  assert.notEqual(key, t3DetailScopeKey('content:1', { ...expected,
    identity: { ...expected.identity, captureGeneration: 'capture:8' } }))
  assert.notEqual(key, t3DetailScopeKey('content:1', { ...expected,
    credentialScope: { kind: 'environment_owner', environmentId } }))
  assert.equal(key.includes(connected.connection.credential), false)
})
