import assert from 'node:assert/strict'
import test from 'node:test'

import type { McpTransportConfig } from '@nessie/schemas'

import { applyAuthSecretToTransport, canManageInstanceScope } from '../src/index.js'

const httpTransport: McpTransportConfig = {
  transport: 'http',
  url: 'https://mcp.example.com/mcp',
}

test('bearer auth becomes an Authorization header', () => {
  const applied = applyAuthSecretToTransport(httpTransport, { method: 'bearer' }, 'tok-1')
  assert.equal(
    applied.transport === 'http' ? applied.headers?.Authorization : undefined,
    'Bearer tok-1',
  )
})

test('oauth2 tokens are applied as bearer tokens', () => {
  const applied = applyAuthSecretToTransport(
    httpTransport,
    {
      method: 'oauth2',
      authorizationUrl: 'https://auth.example.com/authorize',
      tokenUrl: 'https://auth.example.com/token',
      clientId: 'client',
      clientSecret: 'secret',
      scopes: [],
    },
    'tok-2',
  )
  assert.equal(
    applied.transport === 'http' ? applied.headers?.Authorization : undefined,
    'Bearer tok-2',
  )
})

test('api_key auth uses the configured header name and prefix', () => {
  const applied = applyAuthSecretToTransport(
    httpTransport,
    { method: 'api_key', headerName: 'X-Api-Key', valuePrefix: 'Key ' },
    'k-9',
  )
  assert.equal(
    applied.transport === 'http' ? applied.headers?.['X-Api-Key'] : undefined,
    'Key k-9',
  )
})

test('basic auth encodes the credential as an Authorization header', () => {
  const applied = applyAuthSecretToTransport(
    httpTransport,
    { method: 'basic' },
    'alicia:correct-horse-battery-staple',
  )
  assert.equal(
    applied.transport === 'http' ? applied.headers?.Authorization : undefined,
    'Basic YWxpY2lhOmNvcnJlY3QtaG9yc2UtYmF0dGVyeS1zdGFwbGU=',
  )
})

test('unparseable auth config falls back to bearer semantics', () => {
  const applied = applyAuthSecretToTransport(httpTransport, { nonsense: true }, 'tok-3')
  assert.equal(
    applied.transport === 'http' ? applied.headers?.Authorization : undefined,
    'Bearer tok-3',
  )
})

test('no secret / none method leaves the transport untouched', () => {
  assert.equal(applyAuthSecretToTransport(httpTransport, { method: 'bearer' }, null), httpTransport)
  const noneApplied = applyAuthSecretToTransport(httpTransport, { method: 'none' }, 'tok')
  assert.equal(noneApplied.transport === 'http' ? noneApplied.headers : undefined, undefined)
})

// ─── canManageInstanceScope ─────────────────────────────────────────────────

test('owners and admins manage the same connector scopes', () => {
  for (const role of ['owner', 'admin'] as const) {
    const access = { role, teamIds: ['team-a'], projectIds: ['project-a'], channelIds: ['channel-a'] }
    for (const [scopeType, scopeId] of [
      ['user', 'u1'], ['organization', 'org'], ['system', 'system'],
      ['project', 'project-a'], ['team', 'team-a'], ['channel', 'channel-a'],
    ]) {
      assert.equal(canManageInstanceScope(access, 'u1', scopeType, scopeId), true, `${role}/${scopeType}`)
    }
    for (const scopeType of ['project', 'team', 'channel']) {
      assert.equal(canManageInstanceScope(access, 'u1', scopeType, 'sibling'), false)
      assert.equal(canManageInstanceScope({ role }, 'u1', scopeType, 'unknown'), false)
    }
    assert.equal(canManageInstanceScope(access, 'u1', 'user', 'another-user'), false)
  }
})

test('members manage only their own user scope', () => {
  const member = { role: 'member' as const }
  assert.equal(canManageInstanceScope(member, 'u1', 'user', 'u1'), true)
  assert.equal(canManageInstanceScope(member, 'u1', 'user', 'u2'), false)
  assert.equal(canManageInstanceScope(member, 'u1', 'organization', 'org1'), false)
  assert.equal(canManageInstanceScope({ role: null }, 'u1', 'user', 'u1'), true)
})
