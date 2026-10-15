import assert from 'node:assert/strict'
import test from 'node:test'

import {
  mcpRegistryDescriptorFingerprint,
  mcpRegistryDescriptorName,
  type McpRegistryDescriptorRow,
} from '../src/mcp-registry-descriptor.js'
import {
  fingerprintMcpToolDescriptor,
  isCurrentAllowedMcpToolGrant,
} from '../src/mcp-tool-grant-fingerprint.js'

const descriptor: McpRegistryDescriptorRow = {
  toolId: 'mcp:instance:fallback',
  transportConfig: { toolName: 'records:read' },
  description: 'Read a record',
  inputSchema: { type: 'object', properties: { id: { type: 'string' } }, required: ['id'] },
  outputSchema: null,
  metadata: { requiresExplicitGrant: true, mcpToolDescriptorAnnotations: { readOnlyHint: true } },
}

const fingerprint = (row: McpRegistryDescriptorRow): string => {
  const name = mcpRegistryDescriptorName(row)
  assert.notEqual(name, null)
  return mcpRegistryDescriptorFingerprint(row, name!)
}

test('configured names retain exact precedence, namespaces, whitespace and Unicode', () => {
  for (const name of ['records:read', ' ', ' číst:資料 ']) {
    assert.equal(mcpRegistryDescriptorName({ toolId: 'mcp:instance:fallback',
      transportConfig: { toolName: name } }), name)
    assert.equal(mcpRegistryDescriptorName({ toolId: 'malformed', transportConfig: { toolName: name } }), name)
  }
})

test('absent and malformed transport configuration retain the last-colon fallback', () => {
  const decoratedArray = Object.assign([], { toolName: 'must-not-be-used' })
  for (const transportConfig of [null, undefined, false, 7, 'tool', [], decoratedArray, {},
    { toolName: '' }, { toolName: null }, { toolName: 1 }, { toolName: ['wrong'] }]) {
    assert.equal(mcpRegistryDescriptorName({ toolId: 'mcp:instance:records:read', transportConfig }), 'read')
  }
  assert.equal(mcpRegistryDescriptorName({ toolId: ':read', transportConfig: null }), 'read')
})

test('a missing name stays null rather than manufacturing a callable descriptor', () => {
  for (const toolId of ['', 'read', ':', 'mcp:instance:', 'mcp:instance:records:']) {
    for (const transportConfig of [null, { toolName: '' }]) {
      assert.equal(mcpRegistryDescriptorName({ toolId, transportConfig }), null)
    }
  }
})

test('the persisted descriptor retains its pre-refactor consent fingerprint', () => {
  const legacy = fingerprintMcpToolDescriptor({
    annotations: { readOnlyHint: true }, description: descriptor.description,
    inputSchema: descriptor.inputSchema, name: 'records:read', outputSchema: null,
  })
  // Fixed canonical descriptor digest, independent of the new row adapter.
  assert.equal(legacy, 'sha256:a8005916137444aee6e2950c0b4711d4f8e411b0ff1e7970bd59dd7266ff7484')
  assert.equal(fingerprint(descriptor), legacy)
})

test('registry facts and reordered object keys never become descriptor annotations', () => {
  const expected = fingerprint(descriptor)
  assert.equal(fingerprint({ ...descriptor,
    inputSchema: { required: ['id'], properties: { id: { type: 'string' } }, type: 'object' },
    metadata: { requiresExplicitGrant: false, classification: 'changed', readOnlyHint: false,
      mcpToolDescriptorAnnotations: { readOnlyHint: true } },
  }), expected)
})

test('every descriptor authority change invalidates an old allowed grant', () => {
  const current = fingerprint(descriptor)
  const grant = { state: 'allowed', config: { descriptorFingerprint: current } }
  assert.equal(isCurrentAllowedMcpToolGrant(grant, current), true)
  const changed: McpRegistryDescriptorRow[] = [
    { ...descriptor, transportConfig: { toolName: 'records:write' } },
    { ...descriptor, description: 'Read a private record' },
    { ...descriptor, inputSchema: { type: 'object', required: ['other'] } },
    { ...descriptor, outputSchema: { type: 'string' } },
    { ...descriptor, metadata: { mcpToolDescriptorAnnotations: { readOnlyHint: false } } },
  ]
  for (const row of changed) {
    const next = fingerprint(row)
    assert.notEqual(next, current)
    assert.equal(isCurrentAllowedMcpToolGrant(grant, next), false)
  }
  for (const denied of [{ state: 'denied', config: grant.config },
    { state: 'allowed', config: null }, { state: 'allowed', config: {} }]) {
    assert.equal(isCurrentAllowedMcpToolGrant(denied, current), false)
  }
})

test('historic malformed metadata and absent output preserve empty-annotation consent', () => {
  const expected = fingerprintMcpToolDescriptor({ annotations: {}, description: descriptor.description,
    inputSchema: descriptor.inputSchema, name: 'records:read', outputSchema: null })
  for (const metadata of [null, undefined, [], false, 'invalid', {},
    { mcpToolDescriptorAnnotations: null }, { mcpToolDescriptorAnnotations: [] },
    { mcpToolDescriptorAnnotations: 'invalid' }]) {
    assert.equal(fingerprint({ ...descriptor, metadata, outputSchema: undefined }), expected)
  }
})
