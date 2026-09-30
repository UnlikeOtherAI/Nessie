import assert from 'node:assert/strict'
import test from 'node:test'

import type { McpClientManager } from '@nessie/mcp-client'
import type { PrismaClient } from '@prisma/client'
import { TeamScopeError } from '@nessie/db'

import {
  buildAuthorizedTransport,
  callInstanceTool,
  resolveInstanceMcpTransport,
  withInstanceMcpConnection,
} from '../src/mcp-instance-call.js'
import { transportToConnectionSpec } from '../src/mcp-instance-probe.js'

// Authenticated resolver and MRTR positives run against the actual restricted
// shared-team fixture. A Prisma-shaped object is not a source of authority.
test('an instance tuple cannot cause content or secret reads without original admission', async () => {
  let reads = 0, secrets = 0
  const prisma = new Proxy({}, { get: () => { reads += 1; throw new Error('No read is admitted.') } })
  await assert.rejects(resolveInstanceMcpTransport(prisma as PrismaClient, 'instance-1', {
    userId: 'user-1', organizationId: 'org-1',
  }, { resolve: async () => { secrets += 1; return 'REFUSED-LOOKUP-SENTINEL' } }), TeamScopeError)
  assert.equal(reads, 0)
  assert.equal(secrets, 0)
})

test('an unadmitted connection action cannot open a provider', async () => {
  let opened = 0, actions = 0
  const input = { transport: { transport: 'http' as const, url: 'https://93.184.216.34/mcp' },
    managerFactory: () => ({ open: async () => { opened += 1; return 'connection-1' },
      closeAll: async () => undefined }) as unknown as McpClientManager }
  await assert.rejects(withInstanceMcpConnection(input, async () => { actions += 1; return 'refused' }), TeamScopeError)
  await assert.rejects(callInstanceTool({ ...input, toolName: 'crm_record_get', args: {} }), TeamScopeError)
  assert.equal(opened, 0)
  assert.equal(actions, 0)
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
