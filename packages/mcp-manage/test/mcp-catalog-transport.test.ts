import assert from 'node:assert/strict'
import test from 'node:test'

import { MCP_CATALOG_ERROR_CODES, McpCatalogError, resolveInstanceTransport, updateCustomCatalogTransport } from '../src/index.js'
import { actorCtx, makeRow, makeStub, USER_A, USER_B } from './mcp-catalog-fixture.js'

test('custom transport correction preserves the destination and connection defaults', async () => {
  const original = makeRow({
    protocol: 'sse',
    status: 'published',
    visibility: 'public',
    defaultTransportConfig: {
      transport: 'sse',
      url: 'https://1.1.1.1/mcp',
      headers: { Authorization: 'fixture-only' },
    },
  })
  const { prisma, rows } = makeStub([original])
  await updateCustomCatalogTransport(prisma, actorCtx(USER_A), original.id, 'http')
  const saved = rows.get(original.id)
  assert.equal(saved?.protocol, 'http')
  assert.deepEqual(saved?.defaultTransportConfig, {
    transport: 'http',
    url: 'https://1.1.1.1/mcp',
    headers: { Authorization: 'fixture-only' },
  })
  const resolved = resolveInstanceTransport(
    { transportConfig: {} } as Parameters<typeof resolveInstanceTransport>[0],
    { defaultTransportConfig: saved?.defaultTransportConfig },
  )
  assert.equal(resolved.transport, 'http')
  if (resolved.transport === 'http') assert.equal(resolved.url, 'https://1.1.1.1/mcp')
})

test('a legacy human-authored app can correct its saved SSE transport', async () => {
  const row = makeRow({
    defaultTransportConfig: { transport: 'sse', url: 'https://1.1.1.1/mcp' },
  })
  const { prisma, rows } = makeStub([row], [], 'nessie')
  await updateCustomCatalogTransport(prisma, actorCtx(USER_A), row.id, 'http')
  assert.equal(rows.get(row.id)?.protocol, 'http')
})

test('custom transport correction refuses other owners and registry entries', async () => {
  const row = makeRow({
    status: 'published', visibility: 'public', ownerUserId: USER_A,
    defaultTransportConfig: { transport: 'sse', url: 'https://1.1.1.1/mcp' },
  })
  const { prisma } = makeStub([row])
  await assert.rejects(
    () => updateCustomCatalogTransport(prisma, actorCtx(USER_B), row.id, 'http'),
    (error: unknown) => error instanceof McpCatalogError && error.code === MCP_CATALOG_ERROR_CODES.FORBIDDEN,
  )
  const registry = makeStub([row], [], 'mcp_registry')
  await assert.rejects(
    () => updateCustomCatalogTransport(registry.prisma, actorCtx(USER_A), row.id, 'http'),
    (error: unknown) => error instanceof McpCatalogError && error.code === MCP_CATALOG_ERROR_CODES.FORBIDDEN,
  )
})

test('custom transport correction refuses an unsafe saved endpoint', async () => {
  const row = makeRow({
    defaultTransportConfig: { transport: 'sse', url: 'http://127.0.0.1:5454/mcp' },
  })
  const { prisma, rows } = makeStub([row])
  await assert.rejects(
    () => updateCustomCatalogTransport(prisma, actorCtx(USER_A), row.id, 'http'),
    (error: unknown) => error instanceof McpCatalogError
      && error.code === MCP_CATALOG_ERROR_CODES.TRANSPORT_CONFIG_INVALID,
  )
  assert.equal(rows.get(row.id)?.protocol, row.protocol)
})

test('custom transport correction does not restore a concurrent destination change', async () => {
  const row = makeRow({
    defaultTransportConfig: { transport: 'sse', url: 'https://1.1.1.1/mcp' },
  })
  const { prisma, rows } = makeStub([row])
  const originalUpdateMany = prisma.mcpCatalogEntry.updateMany.bind(prisma.mcpCatalogEntry)
  ;(prisma.mcpCatalogEntry as unknown as { updateMany: typeof originalUpdateMany }).updateMany = async (args) => {
    rows.set(row.id, {
      ...row,
      defaultTransportConfig: { transport: 'sse', url: 'https://9.9.9.9/mcp' },
    })
    return originalUpdateMany(args)
  }
  await assert.rejects(
    () => updateCustomCatalogTransport(prisma, actorCtx(USER_A), row.id, 'http'),
    (error: unknown) => error instanceof McpCatalogError
      && error.code === MCP_CATALOG_ERROR_CODES.INVALID_TRANSITION,
  )
  assert.deepEqual(rows.get(row.id)?.defaultTransportConfig, {
    transport: 'sse', url: 'https://9.9.9.9/mcp',
  })
})
