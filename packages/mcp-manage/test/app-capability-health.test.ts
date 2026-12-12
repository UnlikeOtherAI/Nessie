import assert from 'node:assert/strict'
import test from 'node:test'
import { McpTransportError } from '@nessie/mcp-client'
import type { PrismaClient } from '@prisma/client'
import type { AuthorizedActionContext } from '@nessie/schemas'
import { captureConnectionCapabilities, persistAppCapabilities, type AppCapabilityDiscovery }
  from '../src/apps/app-capabilities.js'
import type { McpInstanceRow } from '../src/index.js'
import { ENDPOINT, makeFakeManagerFactory, descriptors } from './app-capabilities.fixture.js'

// ─── persistence ────────────────────────────────────────────────────────────

type HealthUpsert = {
  where: { catalogEntryId: string }
  create: Record<string, unknown>
  update: Record<string, unknown>
}

type CatalogUpdate = { where: { id: string }; data: Record<string, unknown> }

/**
 * The two writes a discovery makes, plus the two reads a capture makes on its
 * way there (the catalogue row it resolves a transport from, and the 7-level
 * credential chain). `catalogEntry: null` is a row that has gone.
 */
const makeStubPrisma = (
  reads: { catalogEntry?: Record<string, unknown> | null } = {},
): {
  prisma: PrismaClient
  healthUpserts: HealthUpsert[]
  catalogUpdates: CatalogUpdate[]
} => {
  const healthUpserts: HealthUpsert[] = []
  const catalogUpdates: CatalogUpdate[] = []
  const prisma = {
    mcpCatalogEntry: {
      findUnique: async () => reads.catalogEntry ?? null,
      findFirst: async () => reads.catalogEntry ?? null,
      update: async (args: CatalogUpdate) => {
        if ('health' in args.data) {
          const health = args.data.health as Record<string, unknown>
          healthUpserts.push({
            where: { catalogEntryId: args.where.id },
            create: { ...health, checkedAt: args.data.healthCheckedAt },
            update: { ...health, checkedAt: args.data.healthCheckedAt },
          })
          return {}
        }
        catalogUpdates.push(args)
        return {}
      },
    },
    mcpServerInstance: { findUnique: async () => instanceRow() },
    mcpServerCredentialOverride: { findUnique: async () => null },
  } as unknown as PrismaClient
  return { prisma, healthUpserts, catalogUpdates }
}

const discovery = (
  overrides: Partial<AppCapabilityDiscovery> = {},
): AppCapabilityDiscovery => ({
  reachable: true,
  initializationSuccessful: true,
  latencyMs: 12,
  toolCount: 42,
  resourceCount: 3,
  promptCount: 1,
  descriptors: [],
  error: null,
  ...overrides,
})

const CHECKED_AT = new Date('2026-08-29T09:00:00.000Z')

test('a successful discovery writes the health row and caches the counts', async () => {
  const { prisma, healthUpserts, catalogUpdates } = makeStubPrisma()

  await persistAppCapabilities(prisma, 'catalog-1', discovery(), CHECKED_AT)

  assert.equal(healthUpserts.length, 1)
  assert.deepEqual(healthUpserts[0]?.where, { catalogEntryId: 'catalog-1' })
  assert.deepEqual(healthUpserts[0]?.update, {
    reachable: true,
    initializationSuccessful: true,
    latencyMs: 12,
    toolCount: 42,
    resourceCount: 3,
    promptCount: 1,
    checkedAt: CHECKED_AT,
    error: null,
  })
  assert.deepEqual(catalogUpdates, [
    {
      where: { id: 'catalog-1' },
      data: {
        toolCount: 42,
        resourceCount: 3,
        promptCount: 1,
        capabilitiesAt: CHECKED_AT,
      },
    },
  ])
})

test('a failed discovery records the failure and leaves the cached counts alone', async () => {
  const { prisma, healthUpserts, catalogUpdates } = makeStubPrisma()

  await persistAppCapabilities(
    prisma,
    'catalog-1',
    discovery({
      reachable: false,
      initializationSuccessful: false,
      toolCount: null,
      resourceCount: null,
      promptCount: null,
      descriptors: null,
      error: 'connect ECONNREFUSED',
    }),
    CHECKED_AT,
  )

  assert.equal(healthUpserts.length, 1)
  assert.equal(healthUpserts[0]?.update.reachable, false)
  assert.equal(healthUpserts[0]?.update.error, 'connect ECONNREFUSED')
  // Blanking here would empty every card each time an app had a bad minute.
  assert.deepEqual(catalogUpdates, [])
})

test('an undetermined count is omitted from the update, never written as null', async () => {
  const { prisma, catalogUpdates } = makeStubPrisma()

  await persistAppCapabilities(
    prisma,
    'catalog-1',
    discovery({ resourceCount: null, promptCount: null }),
    CHECKED_AT,
  )

  assert.deepEqual(catalogUpdates[0]?.data, { toolCount: 42, capabilitiesAt: CHECKED_AT })
})

test('an unbounded upstream error is truncated before it reaches the health row', async () => {
  const { prisma, healthUpserts } = makeStubPrisma()

  await persistAppCapabilities(
    prisma,
    'catalog-1',
    discovery({ initializationSuccessful: false, toolCount: null, error: 'x'.repeat(5_000) }),
    CHECKED_AT,
  )

  assert.equal((healthUpserts[0]?.update.error as string).length, 500)
})

// ─── The call site ──────────────────────────────────────────────────────────

/**
 * Discovery and persistence exist to be *called*: with no call site the cached
 * counts are never written (so the detail page's Resources and Prompts tiles
 * cannot render) and `mcp_server_health` stays empty (so `loadUnreachableAppIds`
 * always answers "everything is fine"). These pin that the connect flow's own
 * entry point does both.
 */

const ORG = '00000000-0000-4000-8000-00000000000a'
const MEMBER = '00000000-0000-4000-8000-0000000000c1'

const connectionContext = (prisma: PrismaClient) => ({
  prisma,
  actorContext: {
    tenant: { organizationId: ORG },
    actor: { actorId: MEMBER, actorType: 'user', roles: [] },
    actionContext: {},
  } as unknown as AuthorizedActionContext,
})

const instanceRow = (): McpInstanceRow =>
  ({
    id: 'instance-1',
    catalogEntryId: 'catalog-1',
    organizationId: ORG,
    scopeType: 'user',
    scopeId: MEMBER,
    credentialRef: null,
    transportConfig: {},
    discoveredTools: [],
    lifecycleState: 'active',
    healthLastCheckedAt: null,
    healthFailureCount: 0,
    lastError: null,
    installedBy: MEMBER,
    createdAt: new Date(),
    updatedAt: new Date(),
  }) as unknown as McpInstanceRow

const makeConnectionPrisma = () =>
  makeStubPrisma({
    catalogEntry: {
      id: 'catalog-1',
      authMethod: 'none',
      authConfig: { method: 'none' },
      defaultTransportConfig: { transport: 'http', url: ENDPOINT },
    },
  })

test('capturing a live connection writes its health row and caches its counts', async () => {
  const { prisma, healthUpserts, catalogUpdates } = makeConnectionPrisma()
  const { factory } = makeFakeManagerFactory({
    listTools: () => descriptors,
    advertised: { tools: true, resources: true, prompts: true },
    resources: [{}],
    prompts: [{}, {}],
  })

  const result = await captureConnectionCapabilities(
    { ...connectionContext(prisma), managerFactory: factory },
    instanceRow(),
  )

  assert.equal(result?.toolCount, 2)
  assert.equal(healthUpserts[0]?.update.reachable, true)
  assert.deepEqual(catalogUpdates[0]?.data.toolCount, 2)
  assert.deepEqual(catalogUpdates[0]?.data.resourceCount, 1)
  assert.deepEqual(catalogUpdates[0]?.data.promptCount, 2)
})

test('an unreachable server is recorded as unavailable, and never thrown at the caller', async () => {
  // This row is the only thing `loadUnreachableAppIds` reads, and the connect
  // that discovered it must still succeed.
  const { prisma, healthUpserts, catalogUpdates } = makeConnectionPrisma()
  const { factory } = makeFakeManagerFactory({
    open: () => Promise.reject(new McpTransportError('connect ECONNREFUSED')),
  })

  const result = await captureConnectionCapabilities(
    { ...connectionContext(prisma), managerFactory: factory },
    instanceRow(),
  )

  assert.equal(result?.reachable, false)
  assert.equal(healthUpserts[0]?.update.reachable, false)
  // Nothing was learned, so no cached count is overwritten.
  assert.deepEqual(catalogUpdates, [])
})

test('a capture that cannot even resolve the app answers null rather than failing the connect', async () => {
  const { prisma, healthUpserts } = makeStubPrisma({ catalogEntry: null })
  const { factory, calls } = makeFakeManagerFactory()

  const result = await captureConnectionCapabilities(
    { ...connectionContext(prisma), managerFactory: factory },
    instanceRow(),
  )

  assert.equal(result, null)
  assert.equal(calls.opened, 0, 'nothing is dialled without a resolved transport')
  assert.deepEqual(healthUpserts, [])
})
