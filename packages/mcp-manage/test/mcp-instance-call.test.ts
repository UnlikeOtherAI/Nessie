import assert from 'node:assert/strict'
import test from 'node:test'

import type { McpClientManager } from '@nessie/mcp-client'
import type { PrismaClient } from '@prisma/client'

import {
  buildAuthorizedTransport,
  callInstanceTool,
  resolveInstanceMcpTransport,
  withInstanceMcpConnection,
} from '../src/mcp-instance-call.js'
import { transportToConnectionSpec } from '../src/mcp-instance-probe.js'

test('an auth-requiring MCP instance has no callable transport without a resolved secret', async () => {
  let secretLookups = 0
  const prisma = {
    mcpServerInstance: {
      findUnique: async () => ({
        id: 'instance-1',
        credentialRef: 'secret_missing',
        scopeType: 'user',
        scopeId: 'user-1',
        transportConfig: {},
        lifecycleState: 'active',
        catalogEntry: {
          authMethod: 'oauth2',
          authConfig: { method: 'oauth2' },
          defaultTransportConfig: { transport: 'http', url: 'https://example.test/mcp' },
        },
      }),
    },
    mcpServerCredentialOverride: { findUnique: async () => null },
  } as unknown as PrismaClient

  const resolved = await resolveInstanceMcpTransport(
    prisma,
    'instance-1',
    { userId: 'user-1' },
    {
      resolve: async () => {
        secretLookups += 1
        return null
      },
    },
  )

  assert.equal(resolved, null)
  assert.equal(secretLookups, 1)
})

test('a credential-free MCP instance remains callable without a secret', async () => {
  const prisma = {
    mcpServerInstance: {
      findUnique: async () => ({
        id: 'instance-1',
        credentialRef: null,
        scopeType: 'user',
        scopeId: 'user-1',
        transportConfig: {},
        lifecycleState: 'active',
        catalogEntry: {
          authMethod: 'none',
          authConfig: { method: 'none' },
          defaultTransportConfig: { transport: 'http', url: 'https://example.test/mcp' },
        },
      }),
    },
    mcpServerCredentialOverride: { findUnique: async () => null },
  } as unknown as PrismaClient

  const resolved = await resolveInstanceMcpTransport(
    prisma,
    'instance-1',
    { userId: 'user-1' },
    { resolve: async () => null },
  )

  assert.deepEqual(resolved?.transport, {
    transport: 'http',
    url: 'https://example.test/mcp',
  })
})

test('a pending OAuth instance preserves its lifecycle for the sign-in surface', async () => {
  const prisma = {
    mcpServerInstance: {
      findUnique: async () => ({
        id: 'instance-1',
        credentialRef: null,
        scopeType: 'user',
        scopeId: 'user-1',
        transportConfig: {},
        lifecycleState: 'pending_setup',
        catalogEntry: {
          authMethod: 'oauth2',
          authConfig: { method: 'oauth2' },
          defaultTransportConfig: { transport: 'http', url: 'https://example.test/mcp' },
        },
      }),
    },
    mcpServerCredentialOverride: { findUnique: async () => null },
  } as unknown as PrismaClient

  const resolved = await resolveInstanceMcpTransport(
    prisma,
    'instance-1',
    { userId: 'user-1' },
    { resolve: async () => null },
  )

  assert.equal(resolved?.lifecycleState, 'pending_setup')
  assert.equal(resolved?.authMethod, 'oauth2')
})

test('callInstanceTool passes an MRTR continuation beside the frozen arguments and always closes', async () => {
  const calls: Array<{ name: string; args: unknown; opts: unknown }> = []
  const closed: string[] = []
  const manager = {
    open: async () => 'connection-1',
    callTool: async (_id: string, name: string, args: unknown, opts: unknown) => {
      calls.push({ name, args, opts })
      return { isError: false, content: [], resultType: 'complete' as const }
    },
    close: async (id: string) => { closed.push(id) },
    closeAll: async () => undefined,
  }
  const continuation = {
    inputResponses: { approval: { action: 'accept', content: { approved: true } } },
    requestState: 'sealed-state',
  }
  const result = await callInstanceTool({
    // A public literal address: the SSRF guard runs without a DNS lookup.
    transport: { transport: 'http', url: 'https://93.184.216.34/mcp' },
    toolName: 'crm_merge_records',
    args: { survivor_id: 'rec_a' },
    continuation,
    timeoutMs: 20_000,
    managerFactory: () => manager as unknown as McpClientManager,
  })

  assert.equal(result.resultType, 'complete')
  assert.deepEqual(calls, [{
    name: 'crm_merge_records',
    args: { survivor_id: 'rec_a' },
    opts: { timeoutMs: 20_000, abort: undefined, continuation },
  }])
  assert.deepEqual(closed, ['connection-1'])

  // Without a continuation the call is exactly the plain one.
  calls.length = 0
  await callInstanceTool({
    transport: { transport: 'http', url: 'https://93.184.216.34/mcp' },
    toolName: 'crm_record_get',
    args: { id: 'rec_1' },
    managerFactory: () => manager as unknown as McpClientManager,
  })
  assert.deepEqual(calls[0]?.opts, { timeoutMs: undefined, abort: undefined })
})

test('withInstanceMcpConnection refuses an unsafe endpoint before opening anything', async () => {
  let opened = 0
  await assert.rejects(withInstanceMcpConnection({
    transport: { transport: 'http', url: 'http://127.0.0.1:9/mcp' },
    managerFactory: () => ({
      open: async () => { opened += 1; return 'connection-1' },
      close: async () => undefined,
      closeAll: async () => undefined,
    }) as unknown as McpClientManager,
  }, async () => 'unreachable'))
  assert.equal(opened, 0)
})

test('only a transport that opted in opens a stateless connection', () => {
  const url = 'https://93.184.216.34/mcp'
  assert.deepEqual(transportToConnectionSpec({ transport: 'http', url, statelessMcp: true }), {
    transport: 'http', url, headers: undefined, statelessMcp: true,
  })
  // Absent or false: exactly the spec every other connector always got.
  const plain = [{ transport: 'http' as const, url }, { transport: 'http' as const, url, statelessMcp: false }]
  for (const config of plain) {
    const spec = transportToConnectionSpec(config)
    assert.deepEqual(spec, { transport: 'http', url, headers: undefined })
    assert.equal('statelessMcp' in spec, false)
  }
})

test('a managed instance inherits the opt-in from its catalog entry, beside its app key', () => {
  // The deep-crm entry's default carries the flag; the managed instance's own
  // config names only its endpoint, as enable writes it.
  const transport = buildAuthorizedTransport({
    catalogDefaultTransportConfig: { transport: 'http', url: 'https://api.deepcrm.live/mcp', statelessMcp: true },
    instanceTransportConfig: { transport: 'http', url: 'https://crm.example.com/mcp' },
    authConfig: { method: 'bearer' },
    secret: 'dck_app_key',
  })
  assert.deepEqual(transport, {
    transport: 'http',
    url: 'https://crm.example.com/mcp',
    statelessMcp: true,
    headers: { Authorization: 'Bearer dck_app_key' },
  })
  assert.deepEqual(transportToConnectionSpec(transport), {
    transport: 'http',
    url: 'https://crm.example.com/mcp',
    headers: { Authorization: 'Bearer dck_app_key' },
    statelessMcp: true,
  })
})

test('an aborted tool is released by closing the connection exactly once', { timeout: 3000 }, async () => {
  const controller = new AbortController()
  let finish: () => void
  const calls: string[] = []
  const manager = {
    open: async () => 'connection',
    callTool: async () => new Promise((_, reject) => {
      finish = () => reject(new Error('connection closed'))
      controller.abort()
    }),
    close: async () => { calls.push('close'); finish() },
    closeAll: async () => { calls.push('all') },
  }
  await assert.rejects(callInstanceTool({ transport: { transport: 'http', url: 'https://93.184.216.34/mcp' },
    abort: controller.signal, toolName: 'orchestrator_capabilities', args: {},
    managerFactory: () => manager as unknown as McpClientManager }), /connection closed/)
  assert.deepEqual(calls, ['close', 'all'])
})

test('the same cancellation reaches initialization and cleanup before any tool is sent', async () => {
  const controller = new AbortController()
  const calls: string[] = []
  const manager = {
    open: async (_spec: unknown, signal: AbortSignal) => {
      assert.equal(signal, controller.signal)
      calls.push('open')
      controller.abort()
      return 'connection'
    },
    callTool: async () => calls.push('tool'),
    close: async () => calls.push('close'),
    closeAll: async () => calls.push('all'),
  }
  await assert.rejects(callInstanceTool({ transport: { transport: 'http', url: 'https://93.184.216.34/mcp' },
    abort: controller.signal, toolName: 'orchestrator_capabilities', args: {},
    managerFactory: () => manager as unknown as McpClientManager }), { name: 'AbortError' })
  assert.deepEqual(calls, ['open', 'close', 'all'])
})
