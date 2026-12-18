import assert from 'node:assert/strict'
import test from 'node:test'

import type { McpClientManager } from '@nessie/mcp-client'
import type { AuthorizedActionContext, McpTransportConfig } from '@nessie/schemas'
import type { PrismaClient } from '@prisma/client'

import {
  applyAuthSecretToTransport,
  applyMcpRequestIdentity,
  assertMcpTransportSafe,
  assertUserAuthoredMcpTransportSafe,
  builtinIntegrationOf,
  createCatalogEntry,
  createInstance,
  MCP_CATALOG_ERROR_CODES,
  MCP_INSTANCE_ERROR_CODES,
  MCP_SECURITY_ERROR_CODES,
  McpCatalogError,
  McpInstanceError,
  McpSecurityError,
  mcpTransportAudience,
  probeConnection,
  transportToConnectionSpec,
} from '../src/index.js'

/**
 * A built-in app lists one of Nessie's own connectors. Like a first-party
 * connector it is Nessie's seed alone that may write its transport, and
 * unlike one it has nothing to dial, sign for or install.
 */

const ORG = '00000000-0000-4000-8000-00000000000a'
const MEMBER = '00000000-0000-4000-8000-0000000000c1'
const BUILTIN = { transport: 'builtin', integration: 'google-workspace' } as const

test('an app is built-in only when its own transport names an Integrations page', () => {
  assert.equal(builtinIntegrationOf(BUILTIN), 'google-workspace')
  assert.equal(builtinIntegrationOf({ transport: 'builtin', integration: 'gmail' }), null)
  assert.equal(builtinIntegrationOf({ transport: 'builtin' }), null)
  assert.equal(builtinIntegrationOf({ transport: 'first_party', provider: 'xero' }), null)
  assert.equal(builtinIntegrationOf({ transport: 'http', url: 'https://mcp.example.com/mcp' }), null)
  assert.equal(builtinIntegrationOf(null), null)
})

test('nothing dials a built-in app, signs for it or puts a credential on it', async () => {
  const transport = BUILTIN as McpTransportConfig
  await assert.rejects(assertMcpTransportSafe(transport), (error: unknown) =>
    error instanceof McpSecurityError && error.code === MCP_SECURITY_ERROR_CODES.BUILTIN_NOT_DIALLED)
  assert.throws(() => transportToConnectionSpec(transport), (error: unknown) =>
    error instanceof McpInstanceError && error.code === MCP_INSTANCE_ERROR_CODES.TRANSPORT_CONFIG_INVALID)
  let opened = false
  const probe = await probeConnection(transport, () => ({
    open: async () => { opened = true; return 'connection' },
    listTools: async () => [],
    close: async () => undefined,
    closeAll: async () => undefined,
  }) as unknown as McpClientManager)
  assert.equal(probe.ok, false)
  assert.equal(opened, false, 'the probe opens nothing for a built-in app')
  assert.deepEqual(applyAuthSecretToTransport(transport, { method: 'oauth2' }, 'secret-token'), BUILTIN)
  assert.throws(() => mcpTransportAudience(transport), /unavailable for built-in apps/)
  assert.throws(() => applyMcpRequestIdentity(transport, {}), /unavailable for built-in apps/)
})

const actor = { tenant: { organizationId: ORG }, actor: { actorId: MEMBER, actorType: 'user', roles: [] },
  actionContext: {} } as unknown as AuthorizedActionContext

const installPrisma = (entry: Record<string, unknown>) => {
  const created: Array<Record<string, unknown>> = []
  const prisma = {
    mcpCatalogEntry: {
      findFirst: async () => ({ ...entry, status: 'published', visibility: 'public', ownerUserId: null, locked: false,
        lockedAt: null, lockedBy: null, label: 'App' }),
      findMany: async () => [],
    },
    organization: { findUnique: async () => ({ externalOrgId: null }) },
    user: { findUnique: async () => ({ uoaSub: null }) },
    teamMember: { findMany: async () => [] },
    guestSetup: { count: async () => 0 },
    projectMember: { findMany: async () => [] },
    channelMember: { findMany: async () => [] },
    organizationMember: { findUnique: async () => ({ id: 'member-1', role: 'member', deactivatedAt: null }) },
    mcpServerInstance: {
      create: async (args: { data: Record<string, unknown> }) => {
        created.push(args.data)
        return { id: 'new', ...args.data }
      },
    },
  }
  return { prisma: prisma as unknown as PrismaClient, created }
}

test('only Nessie\'s seed writes the built-in transport, on no entry or connection a person writes', async () => {
  await assert.rejects(assertUserAuthoredMcpTransportSafe(BUILTIN), (error: unknown) =>
    error instanceof McpSecurityError && error.code === MCP_SECURITY_ERROR_CODES.BUILTIN_RESERVED)

  // A public address literal, so the refusal below is the reservation and not a DNS lookup.
  const remote = installPrisma({ id: 'remote', name: 'remote', organizationId: ORG, authMethod: 'none',
    authConfig: { method: 'none' }, defaultTransportConfig: { transport: 'http', url: 'https://93.184.216.34/mcp' } })
  await assert.rejects(createInstance(remote.prisma, actor, { catalogEntryId: 'remote', scopeType: 'user',
    scopeId: MEMBER, transportConfig: BUILTIN }), (error: unknown) =>
    error instanceof McpInstanceError && error.code === MCP_INSTANCE_ERROR_CODES.TRANSPORT_CONFIG_INVALID
    && /reserved for apps Nessie ships/.test(error.message))
  assert.equal(remote.created.length, 0)

  await assert.rejects(createCatalogEntry(remote.prisma, actor, { name: 'my-gmail', label: 'My Gmail', protocol: 'http',
    authMethod: 'none', authConfig: { method: 'none' }, defaultTransportConfig: BUILTIN }),
  (error: unknown) => error instanceof McpCatalogError
    && error.code === MCP_CATALOG_ERROR_CODES.TRANSPORT_CONFIG_INVALID
    && /reserved for apps Nessie ships/.test(error.message))
})

test('a built-in app is never installed as a connector, whatever transport the request carries', async () => {
  const gmail = installPrisma({ id: 'gmail', name: 'nessie-builtin-gmail', organizationId: null,
    authMethod: 'oauth2', authConfig: { method: 'oauth2' }, defaultTransportConfig: BUILTIN })
  for (const transportConfig of [undefined, {}, { transport: 'http', url: 'https://93.184.216.34/mcp' }]) {
    await assert.rejects(createInstance(gmail.prisma, actor, { catalogEntryId: 'gmail', scopeType: 'user',
      scopeId: MEMBER, ...(transportConfig ? { transportConfig } : {}) }), (error: unknown) =>
      error instanceof McpInstanceError && error.code === MCP_INSTANCE_ERROR_CODES.BUILTIN_APP)
  }
  assert.equal(gmail.created.length, 0)
})
