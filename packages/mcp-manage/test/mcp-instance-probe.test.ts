import assert from 'node:assert/strict'
import test from 'node:test'
import { McpAuthError, type McpConnectionId, type McpToolDescriptor } from '@nessie/mcp-client'
import {
  MCP_INSTANCE_ERROR_CODES, McpInstanceError, probeConnection, resolveInstanceTransport,
} from '../src/index.js'
import {
  baseInstance, makeFakeManagerFactory,
} from './mcp-instance-fixture.js'

test('resolveInstanceTransport prefers instance overrides over catalog defaults', () => {
  const resolved = resolveInstanceTransport(
    {
      ...baseInstance,
      transportConfig: { transport: 'http', url: 'https://override.example/api' },
    },
    {
      defaultTransportConfig: {
        transport: 'http',
        url: 'https://default.example/api',
        headers: { 'X-From': 'catalog' },
      },
    },
  )
  assert.equal(resolved.transport, 'http')
  if (resolved.transport === 'http') {
    assert.equal(resolved.url, 'https://override.example/api')
    assert.deepEqual(resolved.headers, { 'X-From': 'catalog' })
  }
})

test('resolveInstanceTransport falls back to catalog defaults when instance is empty', () => {
  const resolved = resolveInstanceTransport(
    { ...baseInstance, transportConfig: {} },
    {
      defaultTransportConfig: {
        transport: 'stdio',
        command: 'mcp-server',
        args: ['--verbose'],
      },
    },
  )
  assert.equal(resolved.transport, 'stdio')
  if (resolved.transport === 'stdio') {
    assert.equal(resolved.command, 'mcp-server')
    assert.deepEqual(resolved.args, ['--verbose'])
  }
})

test('resolveInstanceTransport throws typed error on invalid shape', () => {
  let thrown: unknown
  try {
    resolveInstanceTransport(
      { ...baseInstance, transportConfig: { transport: 'http' } },
      { defaultTransportConfig: {} },
    )
  } catch (error) {
    thrown = error
  }
  assert.ok(thrown instanceof McpInstanceError)
  assert.equal(
    (thrown as McpInstanceError).code,
    MCP_INSTANCE_ERROR_CODES.TRANSPORT_CONFIG_INVALID,
  )
})

test('probeConnection returns ok=true with descriptors on a clean handshake', async () => {
  const descriptors: McpToolDescriptor[] = [
    { name: 'tool_a', inputSchema: {} },
    { name: 'tool_b', inputSchema: {}, description: 'second' },
  ]
  const { factory, calls } = makeFakeManagerFactory({
    listTools: () => descriptors,
  })
  const result = await probeConnection(
    { transport: 'http', url: 'https://93.184.216.34/mcp' },
    factory,
  )
  assert.equal(result.ok, true)
  assert.equal(result.toolCount, 2)
  assert.deepEqual(result.descriptors, descriptors)
  assert.equal(typeof result.latencyMs, 'number')
  assert.ok(result.latencyMs >= 0)
  assert.equal(calls.closed, 1)
  assert.equal(calls.closedAll, 1)
})

test('probeConnection treats an empty tools array as a successful handshake', async () => {
  const { factory } = makeFakeManagerFactory({ listTools: () => [] })
  const result = await probeConnection(
    { transport: 'http', url: 'https://93.184.216.34/mcp' },
    factory,
  )
  assert.equal(result.ok, true)
  assert.equal(result.toolCount, 0)
  assert.deepEqual(result.descriptors, [])
})

test('probeConnection returns ok=false when open() throws (transport failure)', async () => {
  const { factory, calls } = makeFakeManagerFactory({
    open: () => Promise.reject(new Error('ECONNREFUSED')),
  })
  const result = await probeConnection(
    { transport: 'http', url: 'https://93.184.216.34/mcp' },
    factory,
  )
  assert.equal(result.ok, false)
  assert.match(result.error ?? '', /ECONNREFUSED/)
  assert.equal(result.toolCount, undefined)
  assert.equal(result.descriptors, undefined)
  // open() threw, so close() per-connection was never called; closeAll still ran.
  assert.equal(calls.closed, 0)
  assert.equal(calls.closedAll, 1)
})

test('probeConnection returns ok=false when listTools throws (auth failure)', async () => {
  const { factory } = makeFakeManagerFactory({
    listTools: () => Promise.reject(new Error('401 Unauthorized')),
  })
  const result = await probeConnection(
    { transport: 'http', url: 'https://93.184.216.34/mcp' },
    factory,
  )
  assert.equal(result.ok, false)
  assert.match(result.error ?? '', /401 Unauthorized/)
  assert.equal(result.authStatusCode, undefined)
})

test('probeConnection preserves only typed HTTP 401 and 403 responses', async () => {
  for (const statusCode of [401, 403] as const) {
    const { factory } = makeFakeManagerFactory({
      listTools: () => Promise.reject(new McpAuthError('private upstream detail', { statusCode })),
    })
    const result = await probeConnection(
      { transport: 'http', url: 'https://93.184.216.34/mcp' }, factory,
    )
    assert.equal(result.ok, false)
    assert.equal(result.authStatusCode, statusCode)
  }
})

test('probeConnection returns ok=false when listTools returns a non-array (malformed handshake)', async () => {
  const { factory } = makeFakeManagerFactory({
    listTools: () => ({ tools: 'not-an-array' }) as unknown,
  })
  const result = await probeConnection(
    { transport: 'http', url: 'https://93.184.216.34/mcp' },
    factory,
  )
  assert.equal(result.ok, false)
  assert.match(result.error ?? '', /not an array/)
})

test('probeConnection rejects stdio before opening a child process', async () => {
  let opened = false
  const { factory } = makeFakeManagerFactory({
    open: () => {
      opened = true
      return 'fake-conn-id' as McpConnectionId
    },
  })
  const result = await probeConnection(
    { transport: 'stdio', command: 'node', args: ['server.js'] },
    factory,
  )
  assert.equal(result.ok, false)
  assert.match(result.error ?? '', /stdio transport is disabled/)
  assert.equal(opened, false)
})

test('probeConnection rejects private-network HTTP targets before opening', async () => {
  let opened = false
  const { factory } = makeFakeManagerFactory({
    open: () => {
      opened = true
      return 'fake-conn-id' as McpConnectionId
    },
  })
  const result = await probeConnection(
    { transport: 'http', url: 'http://169.254.169.254/latest/meta-data' },
    factory,
  )
  assert.equal(result.ok, false)
  assert.match(result.error ?? '', /Private or local network/)
  assert.equal(opened, false)
})
