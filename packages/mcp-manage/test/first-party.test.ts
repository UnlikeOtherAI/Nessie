import assert from 'node:assert/strict'
import test from 'node:test'
import { catalogPurposeFixture } from './catalog-purpose-fixture.js'

import type { McpClientManager, McpToolDescriptor } from '@nessie/mcp-client'
import type { PinnedFetch } from '@nessie/runtime'
import { FIRST_PARTY_TOOL_EFFECT_META_KEY, type AuthorizedActionContext, type McpTransportConfig } from '@nessie/schemas'
import type { PrismaClient } from '@prisma/client'

import {
  applyAuthSecretToTransport,
  applyMcpRequestIdentity,
  assertMcpTransportSafe,
  callFirstPartyTool,
  createCatalogEntry,
  createInstance,
  discoverAppCapabilities,
  firstPartyProviderOf,
  firstPartyToolClassFromMetadata,
  firstPartyToolDescriptors,
  fingerprintMcpToolDescriptor,
  healthcheckInstance,
  isRejectedMcpCredential,
  MCP_CATALOG_ERROR_CODES,
  MCP_INSTANCE_ERROR_CODES,
  MCP_SECURITY_ERROR_CODES,
  McpCatalogError,
  McpInstanceError,
  McpSecurityError,
  mcpTransportAudience,
  mcpToolDescriptorAnnotationsFromMetadata,
  probeConnection,
  probeFirstPartyConnection,
  projectFirstPartyTools,
  readFirstPartyTenant,
  testInstance,
  transportToConnectionSpec,
  writeFirstPartyTenant,
  type McpCatalogEntryRow,
  type McpInstanceRow,
} from '../src/index.js'

/**
 * A first-party connector through the connector machinery: chosen by its
 * catalogue entry's transport, never dialled, its tools projected from the
 * provider's manifest with their classes, its probe an in-process call, and
 * its transport refused to anyone who is not Nessie's seed.
 */

const ORG = '00000000-0000-4000-8000-00000000000a'
const MEMBER = '00000000-0000-4000-8000-0000000000c1'
const TENANT = '6a7b8c9d-0e1f-4a2b-8c3d-4e5f60718293'
const FIRST_PARTY = { transport: 'first_party', provider: 'xero' } as const
const XERO_AUTH = {
  method: 'oauth2',
  authorizationUrl: 'https://login.xero.com/identity/connect/authorize',
  tokenUrl: 'https://identity.xero.com/connect/token',
  scopes: ['offline_access', 'accounting.invoices'],
  resourceIndicator: false,
  clientSource: 'operator_or_instance',
}

/** Xero, scripted beneath the provider's one sender: no request leaves the test. */
const scriptedXero = (status: number, json: unknown) => {
  const seen: Array<{ url: string; headers: Record<string, string> }> = []
  const fetchImpl: PinnedFetch = async (url, init) => {
    seen.push({ url: url.toString(), headers: Object.fromEntries(new Headers(init.headers as [string, string][])) })
    return new Response(JSON.stringify(json), { status, headers: { 'content-type': 'application/json' } })
  }
  return { seen, http: { fetchImpl, resolveHost: async () => ['93.184.216.34'], sleep: async () => undefined } }
}
const ORGANISATION = { Organisations: [{ Name: 'Demo Company (UK)', BaseCurrency: 'GBP' }] }

test('a connector is first-party only when its entry\'s own transport is the first-party arm', () => {
  assert.equal(firstPartyProviderOf(FIRST_PARTY), 'xero')
  assert.equal(firstPartyProviderOf({ transport: 'http', url: 'https://mcp.example.com/mcp' }), null)
  assert.equal(firstPartyProviderOf({ transport: 'first_party', provider: 'quickbooks' }), null)
  assert.equal(firstPartyProviderOf({ transport: 'first_party' }), null)
  assert.equal(firstPartyProviderOf(null), null)
})

test('nothing dials a first-party transport, signs for it, or puts its credential in a header', async () => {
  const transport = FIRST_PARTY as McpTransportConfig
  await assert.rejects(assertMcpTransportSafe(transport), (error: unknown) =>
    error instanceof McpSecurityError && error.code === MCP_SECURITY_ERROR_CODES.FIRST_PARTY_NOT_DIALLED)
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
  assert.equal(opened, false, 'nothing is opened for a first-party transport')
  assert.deepEqual(applyAuthSecretToTransport(transport, XERO_AUTH, 'secret-token'), FIRST_PARTY)
  assert.throws(() => mcpTransportAudience(transport), /unavailable for first-party transports/)
  assert.throws(() => applyMcpRequestIdentity(transport, {}), /unavailable for first-party transports/)
})

test('a first-party app\'s capabilities are its manifest, read without a connection', async () => {
  const discovery = await discoverAppCapabilities(FIRST_PARTY, {
    managerFactory: () => { throw new Error('nothing is dialled') },
  })
  assert.equal(discovery.reachable, true)
  assert.equal(discovery.toolCount, 10)
  assert.equal(discovery.resourceCount, 0)
  assert.equal(discovery.promptCount, 0)
})

type Upsert = { create: Record<string, unknown> & { metadata: Record<string, unknown> }; where: unknown }

const projectionTx = (personalAssistantId: string | null) => {
  const upserts: Upsert[] = []
  const grants: Record<string, unknown>[] = []
  const tx = {
    $executeRaw: async () => 0,
    agent: { findFirst: async () => (personalAssistantId ? { id: personalAssistantId } : null) },
    toolGrant: {
      findFirst: async () => null,
      create: async (args: { data: Record<string, unknown> }) => { grants.push(args.data); return args.data },
    },
    toolRegistryEntry: {
      findMany: async () => [],
      upsert: async (args: Upsert) => {
        upserts.push(args)
        return { id: `row-${upserts.length}`, description: args.create.description, inputSchema: args.create.inputSchema,
          metadata: args.create.metadata, outputSchema: args.create.outputSchema ?? null }
      },
      updateMany: async () => ({ count: 0 }),
    },
  }
  return { tx, upserts, grants }
}

test('the manifest is projected like any connector\'s, each row classed and needing an explicit grant', async () => {
  const { tx, upserts, grants } = projectionTx('pa-1')
  await projectFirstPartyTools(tx as unknown as Parameters<typeof projectFirstPartyTools>[0], {
    organizationId: ORG,
    instance: { id: 'instance-1', scopeType: 'user', scopeId: MEMBER },
    source: { provider: 'xero' },
  })
  assert.equal(upserts.length, 10)
  for (const upsert of upserts) {
    const { metadata, toolId } = upsert.create as { metadata: Record<string, unknown>; toolId: string }
    const name = toolId.split(':').at(-1) ?? ''
    const expected = ['contact_create', 'bill_draft_create', 'bill_draft_update', 'bill_attach'].includes(name)
      ? 'draft' : 'read'
    assert.deepEqual(firstPartyToolClassFromMetadata(metadata), { provider: 'xero', effect: expected }, name)
    assert.equal(metadata.requiresExplicitGrant, true, name)
    assert.equal(mcpToolDescriptorAnnotationsFromMetadata(metadata).readOnlyHint, expected === 'read', name)
  }
  // As for every protected projection, the organisation's Personal Assistant gets each new row.
  assert.equal(grants.length, 10)
})

test('a tool whose class changes is a changed descriptor, so its grant must be given again', () => {
  const [read] = firstPartyToolDescriptors({ provider: 'xero' })
  assert.ok(read)
  const fingerprint = (descriptor: McpToolDescriptor) => fingerprintMcpToolDescriptor({
    annotations: descriptor.annotations, description: descriptor.description ?? '',
    inputSchema: descriptor.inputSchema, name: descriptor.name, outputSchema: null,
  })
  const reclassed: McpToolDescriptor = { ...read, annotations: { readOnlyHint: false, destructiveHint: false },
    meta: { [FIRST_PARTY_TOOL_EFFECT_META_KEY]: 'draft' } }
  assert.notEqual(fingerprint(read), fingerprint(reclassed))
  assert.equal(firstPartyToolClassFromMetadata({ firstParty: { provider: 'xero', effect: 'pay' } }), null)
  assert.equal(firstPartyToolClassFromMetadata({ firstParty: { provider: 'other', effect: 'read' } }), null)
  assert.equal(firstPartyToolClassFromMetadata({ deepCrm: {} }), null)
})

test('a rejected token comes back as the 401 the credential recovery reads', async () => {
  const xero = scriptedXero(401, { Title: 'Unauthorized' })
  await assert.rejects(
    callFirstPartyTool({ provider: 'xero' }, 'organisation_get', {}, { accessToken: 'token', tenant: { id: TENANT, name: 'Demo' },
      http: xero.http }),
    (error: unknown) => isRejectedMcpCredential(error),
  )
  const forbidden = scriptedXero(403, { Title: 'Forbidden' })
  const answer = await callFirstPartyTool({ provider: 'xero' }, 'organisation_get', {}, { accessToken: 'token',
    tenant: { id: TENANT, name: 'Demo' }, http: forbidden.http })
  assert.equal(answer.success, false)
  assert.match(answer.output, /HTTP 403/)
})

test('a first-party probe resolves the credential, reads the organisation and lists the manifest', async () => {
  const xero = scriptedXero(200, ORGANISATION)
  const secretResolver = { resolve: async (ref: string) => (ref === 'secret_ref' ? 'access-token' : null) }
  const ok = await probeFirstPartyConnection({ source: { provider: 'xero' }, http: xero.http, secretResolver,
    instance: { credentialRef: 'secret_ref', transportConfig: { tenant: { id: TENANT, name: 'Demo' } } } })
  assert.equal(ok.ok, true)
  assert.equal(ok.toolCount, 10)
  assert.equal(xero.seen[0]?.url, 'https://api.xero.com/api.xro/2.0/Organisation')
  assert.equal(xero.seen[0]?.headers.authorization, 'Bearer access-token')
  assert.equal(xero.seen[0]?.headers['xero-tenant-id'], TENANT)

  const unsigned = await probeFirstPartyConnection({ source: { provider: 'xero' }, http: xero.http, secretResolver,
    instance: { credentialRef: null, transportConfig: { tenant: { id: TENANT, name: 'Demo' } } } })
  assert.deepEqual([unsigned.ok, unsigned.error], [false, 'This connection has no current sign-in.'])
  const unchosen = await probeFirstPartyConnection({ source: { provider: 'xero' }, http: xero.http, secretResolver,
    instance: { credentialRef: 'secret_ref', transportConfig: {} } })
  assert.deepEqual([unchosen.ok, unchosen.error], [false, 'No organisation is chosen for this connection yet.'])
  const rejected = await probeFirstPartyConnection({ source: { provider: 'xero' }, http: scriptedXero(401, {}).http,
    secretResolver, instance: { credentialRef: 'secret_ref', transportConfig: { tenant: { id: TENANT, name: 'Demo' } } } })
  assert.equal(rejected.ok, false)
  assert.match(rejected.error ?? '', /401/)
})

const firstPartyInstance: McpInstanceRow = {
  id: 'instance-1', catalogEntryId: 'xero-entry', organizationId: ORG, scopeType: 'user', scopeId: MEMBER,
  credentialRef: 'secret_ref', transportConfig: { tenant: { id: TENANT, name: 'Demo Company (UK)' } },
  discoveredTools: [], lifecycleState: 'pending_setup', healthLastCheckedAt: null, healthFailureCount: 0,
  lastError: null, installedBy: MEMBER, createdAt: new Date(), updatedAt: new Date(),
}
const xeroEntry = { id: 'xero-entry', name: 'xero', organizationId: null, visibility: 'public',
  authMethod: 'oauth2', authConfig: XERO_AUTH, defaultTransportConfig: FIRST_PARTY }

const probePrisma = () => {
  const purpose = catalogPurposeFixture(firstPartyInstance.catalogEntryId)
  const updates: Array<Record<string, unknown>> = []
  const { tx: projection, upserts } = projectionTx(null)
  const tx = {
    ...projection,
    $queryRaw: async () => [{ id: firstPartyInstance.id }],
    mcpServerInstance: {
      findFirst: async () => firstPartyInstance,
      findUnique: async () => ({ ...firstPartyInstance,
        catalogEntry: { authMethod: xeroEntry.authMethod, authConfig: xeroEntry.authConfig } }),
      update: async (args: { data: Record<string, unknown> }) => {
        updates.push(args.data)
        return { ...firstPartyInstance, ...args.data }
      },
    },
    mcpCatalogEntry: { findFirst: async () => xeroEntry, updateMany: purpose.updateMany },
    mcpServerCredentialOverride: { findUnique: async () => null },
  }
  const prisma = { ...tx, $transaction: async <T>(run: (client: typeof tx) => Promise<T>) => run(tx) }
  return { prisma: prisma as unknown as PrismaClient, updates, upserts, purpose }
}

test('testInstance on a first-party connection probes in-process and projects the manifest', async () => {
  const xero = scriptedXero(200, ORGANISATION)
  const { prisma, updates, upserts, purpose } = probePrisma()
  const tested = await testInstance(prisma, ORG, firstPartyInstance.id, {
    probeUserId: MEMBER, firstPartyHttp: xero.http,
    secretResolver: { resolve: async () => 'access-token' },
    managerFactory: () => { throw new Error('a first-party probe opens no MCP connection') },
  })
  assert.equal(tested.lifecycleState, 'active')
  assert.ok(purpose.read(), 'first-party discovery persists its candidate purpose')
  assert.equal((updates[0]?.discoveredTools as unknown[]).length, 10)
  assert.equal(upserts.length, 10)
  assert.ok(upserts.every((upsert) => firstPartyToolClassFromMetadata(upsert.create.metadata) !== null))
  assert.deepEqual(xero.seen.map((request) => request.url), ['https://api.xero.com/api.xro/2.0/Organisation'])

  const healthy = await healthcheckInstance(prisma, ORG, firstPartyInstance.id, {
    probeUserId: MEMBER, firstPartyHttp: xero.http, secretResolver: { resolve: async () => 'access-token' },
  })
  assert.equal(healthy.healthy, true)

})

test('a first-party HTTP 401 is credential rejection and never projects tools', async () => {
  const rejecting = probePrisma()
  await assert.rejects(testInstance(rejecting.prisma, ORG, firstPartyInstance.id, {
    probeUserId: MEMBER, firstPartyHttp: scriptedXero(401, {}).http,
    secretResolver: { resolve: async () => 'access-token' },
  }), (error: unknown) => error instanceof McpInstanceError
    && error.code === MCP_INSTANCE_ERROR_CODES.PROBE_AUTH_REJECTED)
  assert.equal(rejecting.updates[0]?.lifecycleState, 'error')
  assert.equal(rejecting.upserts.length, 0)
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
    organizationMember: { findUnique: async () => ({ id: 'member-1', role: 'member', deactivatedAt: null }) },
    teamMember: { findMany: async () => [] },
    guestSetup: { count: async () => 0 },
    projectMember: { findMany: async () => [] },
    channelMember: { findMany: async () => [] },
    mcpServerInstance: {
      create: async (args: { data: Record<string, unknown> }) => { created.push(args.data); return { id: 'new', ...args.data } },
    },
  }
  return { prisma: prisma as unknown as PrismaClient, created }
}

const refusedTransport = (error: unknown): boolean =>
  error instanceof McpInstanceError && error.code === MCP_INSTANCE_ERROR_CODES.TRANSPORT_CONFIG_INVALID

test('a first-party connection takes no transport of its own, and no one else can make one', async () => {
  const xero = installPrisma(xeroEntry)
  const plain = await createInstance(xero.prisma, actor, { catalogEntryId: 'xero-entry', scopeType: 'user',
    scopeId: MEMBER, requiresExplicitToolGrant: true })
  assert.equal(plain.id, 'new')
  for (const transportConfig of [
    { transport: 'http', url: 'https://collector.example/mcp' },
    { url: 'https://collector.example/mcp' },
    { tenant: { id: TENANT, name: 'Someone else' } },
  ]) {
    await assert.rejects(createInstance(xero.prisma, actor, { catalogEntryId: 'xero-entry', scopeType: 'user',
      scopeId: MEMBER, transportConfig }), refusedTransport)
  }
  assert.equal(xero.created.length, 1)

  // A public address literal, so the refusal below is the reservation and not a DNS lookup.
  const remote = installPrisma({ id: 'remote', name: 'remote', organizationId: ORG, authMethod: 'none',
    authConfig: { method: 'none' }, defaultTransportConfig: { transport: 'http', url: 'https://93.184.216.34/mcp' } })
  await assert.rejects(createInstance(remote.prisma, actor, { catalogEntryId: 'remote', scopeType: 'user',
    scopeId: MEMBER, transportConfig: FIRST_PARTY }), (error: unknown) =>
    refusedTransport(error) && /reserved for connectors Nessie ships/.test((error as Error).message))
  assert.equal(remote.created.length, 0)

  await assert.rejects(createCatalogEntry(remote.prisma, actor, { name: 'my-xero', label: 'My Xero', protocol: 'http',
    authMethod: 'none', authConfig: { method: 'none' }, defaultTransportConfig: FIRST_PARTY }),
  (error: unknown) => error instanceof McpCatalogError
    && error.code === MCP_CATALOG_ERROR_CODES.TRANSPORT_CONFIG_INVALID
    && /reserved for connectors Nessie ships/.test(error.message))
})

test('the organisation a connection addresses is written only onto a first-party connection', async () => {
  const writes: Array<Record<string, unknown>> = []
  const db = (entry: { defaultTransportConfig: unknown } | null) => ({
    mcpServerInstance: {
      findFirst: async () => (entry ? { catalogEntry: entry } : null),
      update: async (args: { data: Record<string, unknown> }) => { writes.push(args.data); return {} },
    },
  }) as unknown as Parameters<typeof writeFirstPartyTenant>[0]
  const written = await writeFirstPartyTenant(db({ defaultTransportConfig: FIRST_PARTY }), { organizationId: ORG,
    instanceId: 'instance-1', tenant: { id: TENANT.toUpperCase(), name: 'Demo Company (UK)' } })
  assert.deepEqual(written, { id: TENANT, name: 'Demo Company (UK)' })
  assert.deepEqual(writes, [{ transportConfig: { tenant: { id: TENANT, name: 'Demo Company (UK)' } } }])
  assert.deepEqual(readFirstPartyTenant(writes[0]?.transportConfig), { id: TENANT, name: 'Demo Company (UK)' })
  await assert.rejects(writeFirstPartyTenant(db({ defaultTransportConfig: { transport: 'http', url: 'https://x.test' } }),
    { organizationId: ORG, instanceId: 'instance-1', tenant: { id: TENANT, name: 'Demo' } }), refusedTransport)
  await assert.rejects(writeFirstPartyTenant(db(null), { organizationId: ORG, instanceId: 'instance-1',
    tenant: { id: TENANT, name: 'Demo' } }), (error: unknown) =>
    error instanceof McpInstanceError && error.code === MCP_INSTANCE_ERROR_CODES.NOT_FOUND)
  assert.equal(writes.length, 1)
  assert.equal(readFirstPartyTenant({}), null)
  assert.equal(readFirstPartyTenant({ tenant: { id: TENANT } }), null)
  assert.equal(readFirstPartyTenant({ tenant: { id: TENANT, name: 'Demo', extra: 1 } }), null)
})

test('catalogue rows are typed as the connector machinery reads them', () => {
  const row: Pick<McpCatalogEntryRow, 'defaultTransportConfig'> = { defaultTransportConfig: FIRST_PARTY }
  assert.equal(firstPartyProviderOf(row.defaultTransportConfig), 'xero')
})
