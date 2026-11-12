import assert from 'node:assert/strict'
import test from 'node:test'
import { McpAuthError, type McpConnectionId, type McpToolDescriptor } from '@nessie/mcp-client'
import type { PrismaClient } from '@prisma/client'
import type { McpInstanceRow } from '../src/index.js'
import {
  MCP_INSTANCE_ERROR_CODES, McpInstanceError, refreshInstance, testInstance,
} from '../src/index.js'
import {
  PROBE_USER_ID, baseInstance, makeFakeManagerFactory, makeStubPrisma, catalogEntryStub, type RecordedUpdate,
} from './mcp-instance-fixture.js'

test('testInstance keeps lifecycleState off "active" when probe fails', async () => {
  const { prisma, updates, transactionRan } = makeStubPrisma(baseInstance, catalogEntryStub)
  const { factory } = makeFakeManagerFactory({
    listTools: () => Promise.reject(new Error('401 invalid token')),
  })

  let thrown: unknown
  try {
    await testInstance(prisma, 'org-1', baseInstance.id, { probeUserId: PROBE_USER_ID, managerFactory: factory })
  } catch (error) {
    thrown = error
  }

  assert.ok(thrown instanceof McpInstanceError)
  assert.equal((thrown as McpInstanceError).code, MCP_INSTANCE_ERROR_CODES.PROBE_FAILED)
  assert.match((thrown as McpInstanceError).message, /401 invalid token/)

  // Exactly one update — the failure update, after a captured binding.
  assert.equal(updates.length, 1)
  assert.equal(transactionRan.value, true)
  const failureUpdate = updates[0]?.data
  assert.equal((failureUpdate as { lifecycleState?: string }).lifecycleState, 'error')
  assert.notEqual((failureUpdate as { lifecycleState?: string }).lifecycleState, 'active')
  assert.deepEqual(
    (failureUpdate as { healthFailureCount?: unknown }).healthFailureCount,
    { increment: 1 },
  )
  assert.ok(
    (failureUpdate as { healthLastCheckedAt?: unknown }).healthLastCheckedAt instanceof Date,
  )
  // Task #27: lastError must be populated with the probe failure message so
  // the admin UI can render it alongside `lifecycleState='error'`.
  assert.equal((failureUpdate as { lastError?: unknown }).lastError, '401 invalid token')
})

test('typed 401 and 403 probes persist error but keep distinct safe result codes', async () => {
  for (const [statusCode, expected] of [
    [401, MCP_INSTANCE_ERROR_CODES.PROBE_AUTH_REJECTED],
    [403, MCP_INSTANCE_ERROR_CODES.PROBE_ACCESS_DENIED],
  ] as const) {
    const { prisma, updates } = makeStubPrisma(baseInstance, catalogEntryStub)
    const { factory } = makeFakeManagerFactory({
      listTools: () => Promise.reject(new McpAuthError('private response body', { statusCode })),
    })
    await assert.rejects(testInstance(prisma, 'org-1', baseInstance.id,
      { probeUserId: PROBE_USER_ID, managerFactory: factory }),
    (error: unknown) => error instanceof McpInstanceError
      && error.code === expected && !error.message.includes('private response body'))
    assert.equal(updates.length, 1)
    assert.equal((updates[0]?.data as { lifecycleState?: string }).lifecycleState, 'error')
  }
})

test('testInstance transitions to active and projects tools on a successful probe', async () => {
  const { prisma, updates, transactionRan, purpose } = makeStubPrisma(baseInstance, catalogEntryStub)
  const descriptors: McpToolDescriptor[] = [{ name: 'echo', inputSchema: {} }]
  const { factory } = makeFakeManagerFactory({ listTools: () => descriptors })

  const result = await testInstance(prisma, 'org-1', baseInstance.id, { probeUserId: PROBE_USER_ID, managerFactory: factory })

  assert.equal(result.lifecycleState, 'active')
  assert.equal(purpose.read(), null, 'private discovery must not publish catalog purpose metadata')
  assert.deepEqual(result.discoveredTools, descriptors)
  await testInstance(prisma, 'org-1', baseInstance.id, { probeUserId: PROBE_USER_ID,
    managerFactory: makeFakeManagerFactory({ listTools: () => [{ name: 'different', inputSchema: {} }] }).factory })
  assert.equal(purpose.read(), null, 'private refresh must not publish catalog purpose metadata')
  assert.deepEqual(updates[1]?.data.discoveredTools, [{ name: 'different', inputSchema: {} }])
  assert.equal(transactionRan.value, true)
  assert.equal(updates.length, 2)
  const successUpdate = updates[0]?.data as {
    lifecycleState?: string
    healthFailureCount?: number
    healthLastCheckedAt?: unknown
  }
  assert.equal(successUpdate.lifecycleState, 'active')
  assert.equal(successUpdate.healthFailureCount, 0)
  assert.ok(successUpdate.healthLastCheckedAt instanceof Date)
  // Task #27: a successful probe must clear any stale `lastError` left from
  // a previous failed probe so the admin UI stops surfacing it.
  assert.equal(
    (successUpdate as { lastError?: unknown }).lastError,
    null,
  )
})

test('an OAuth probe cannot activate credentials after its connector endpoint changes', async () => {
  const credentialRef = 'mcp-secret:callback-token'
  const instance = { ...baseInstance, scopeType: 'user' as const,
    scopeId: PROBE_USER_ID, credentialRef }
  const oldUrl = 'https://93.184.216.34/mcp'
  let liveTransportConfig: McpInstanceRow['transportConfig'] = {}
  let projected = false
  const { factory } = makeFakeManagerFactory({ listTools: () => {
    liveTransportConfig = { transport: 'http', url: 'https://93.184.216.35/mcp' }
    return []
  } })
  const prisma = {
    mcpServerInstance: { findFirst: async () => instance, findUnique: async () => instance },
    mcpCatalogEntry: { findFirst: async () => catalogEntryStub },
    mcpServerCredentialOverride: { findUnique: async () => null },
    $transaction: async <T>(fn: (tx: unknown) => Promise<T>): Promise<T> => fn({
      $queryRaw: async () => [{ id: instance.id }],
      mcpServerInstance: {
        findFirst: async () => ({ ...instance, transportConfig: liveTransportConfig }),
        findUnique: async () => ({ ...instance, catalogEntry: catalogEntryStub }),
      },
      mcpCatalogEntry: { findFirst: async () => catalogEntryStub },
      mcpServerCredentialOverride: { findUnique: async () => null },
      toolRegistryEntry: { findMany: async () => {
        projected = true
        return []
      } },
    }),
  } as unknown as PrismaClient

  await assert.rejects(
    testInstance(prisma, 'org-1', instance.id, {
      probeUserId: PROBE_USER_ID, managerFactory: factory,
      expectedCredentialRef: credentialRef, expectedTransportUrl: oldUrl,
    }),
    (error: unknown) => error instanceof McpInstanceError
      && error.code === MCP_INSTANCE_ERROR_CODES.TRANSPORT_CONFIG_INVALID,
  )
  assert.equal(projected, false)
})

test('a mixed old-instance and new-catalog snapshot never probes with the old OAuth token', async () => {
  const credentialRef = 'mcp-secret:old-token'
  const instance = { ...baseInstance, scopeType: 'user' as const,
    scopeId: PROBE_USER_ID, credentialRef }
  const newCatalog = { ...catalogEntryStub,
    defaultTransportConfig: { transport: 'http', url: 'https://93.184.216.35/mcp' } }
  let resolvedSecret = false
  let opened = false
  const { factory } = makeFakeManagerFactory({ open: async () => {
    opened = true
    return 'connection-1' as McpConnectionId
  } })
  const prisma = {
    mcpServerInstance: { findFirst: async () => instance, findUnique: async () => instance },
    mcpCatalogEntry: { findFirst: async () => newCatalog },
    mcpServerCredentialOverride: { findUnique: async () => null },
    $transaction: async <T>(fn: (tx: unknown) => Promise<T>): Promise<T> => fn({
      $queryRaw: async () => [{ id: instance.id }],
      mcpServerInstance: {
        findFirst: async () => instance,
        findUnique: async () => ({ ...instance, catalogEntry: newCatalog }),
      },
      mcpCatalogEntry: { findFirst: async () => newCatalog },
      mcpServerCredentialOverride: { findUnique: async () => null },
    }),
  } as unknown as PrismaClient

  await assert.rejects(
    testInstance(prisma, 'org-1', instance.id, {
      probeUserId: PROBE_USER_ID, managerFactory: factory,
      secretResolver: { resolve: async () => {
        resolvedSecret = true
        return 'old-token'
      } },
      expectedCredentialRef: credentialRef,
      expectedTransportUrl: 'https://93.184.216.34/mcp',
    }),
    (error: unknown) => error instanceof McpInstanceError
      && error.code === MCP_INSTANCE_ERROR_CODES.TRANSPORT_CONFIG_INVALID,
  )
  assert.equal(resolvedSecret, false)
  assert.equal(opened, false)
})

test('a failing probe cannot overwrite a connection changed while it was on the network', async () => {
  let live: McpInstanceRow = { ...baseInstance,
    scopeType: 'user', scopeId: PROBE_USER_ID,
    credentialRef: 'mcp-secret:old-token' }
  const { prisma, updates } = makeStubPrisma(live, catalogEntryStub, {
    liveInstance: () => live,
  })
  const { factory } = makeFakeManagerFactory({ listTools: () => {
    live = { ...live, credentialRef: 'mcp-secret:new-token',
      updatedAt: new Date(live.updatedAt.getTime() + 1_000) }
    throw new Error('old endpoint refused the probe')
  } })

  await assert.rejects(
    testInstance(prisma, 'org-1', live.id, {
      probeUserId: PROBE_USER_ID, managerFactory: factory,
    }),
    (error: unknown) => error instanceof McpInstanceError
      && error.code === MCP_INSTANCE_ERROR_CODES.TRANSPORT_CONFIG_INVALID,
  )
  assert.equal(updates.length, 0)
})

test('a manual probe captures the new binding instead of combining an old row with a new catalog', async () => {
  const oldInstance: McpInstanceRow = { ...baseInstance,
    scopeType: 'user', scopeId: PROBE_USER_ID,
    credentialRef: 'mcp-secret:old-token' }
  const newInstance: McpInstanceRow = { ...oldInstance,
    credentialRef: null, updatedAt: new Date(oldInstance.updatedAt.getTime() + 1_000) }
  const newCatalog = { ...catalogEntryStub,
    authMethod: 'oauth2', authConfig: { method: 'oauth2' },
    defaultTransportConfig: { transport: 'http', url: 'https://93.184.216.35/mcp' } }
  let resolvedSecret = false
  let errorWrites = 0
  const tx = {
    $queryRaw: async () => [{ id: oldInstance.id }],
    mcpServerInstance: {
      findFirst: async () => newInstance,
      findUnique: async () => ({ ...newInstance, catalogEntry: newCatalog }),
      update: async () => { errorWrites += 1; return newInstance },
    },
    mcpCatalogEntry: { findFirst: async () => newCatalog },
    mcpServerCredentialOverride: { findUnique: async () => null },
  }
  const prisma = {
    // A read outside the transaction would combine this old credential with
    // the catalog's new URL. The actual capture must use tx throughout.
    mcpServerInstance: { findFirst: async () => oldInstance },
    mcpCatalogEntry: { findFirst: async () => newCatalog },
    $transaction: async <T>(fn: (db: typeof tx) => Promise<T>) => fn(tx),
  } as unknown as PrismaClient
  const { factory } = makeFakeManagerFactory({
    listTools: () => Promise.reject(new Error('needs new authorization')),
  })

  await assert.rejects(
    testInstance(prisma, 'org-1', oldInstance.id, {
      probeUserId: PROBE_USER_ID, managerFactory: factory,
      secretResolver: { resolve: async () => {
        resolvedSecret = true
        return 'old-token'
      } },
    }),
    (error: unknown) => error instanceof McpInstanceError
      && error.code === MCP_INSTANCE_ERROR_CODES.PROBE_FAILED,
  )
  assert.equal(resolvedSecret, false)
  assert.equal(errorWrites, 1)
})

// ─── lastError set-on-failure / clear-on-success (task #27) ─────────────────
//
// Probe failures must persist `lastError` on the McpServerInstance row so the
// admin UI can render a human-readable reason alongside lifecycleState='error'
// + healthFailureCount. The next successful probe must wipe that value (set to
// null) so a recovered server doesn't keep showing a stale message.

test('testInstance persists probe failure message into lastError', async () => {
  const { prisma, updates } = makeStubPrisma(baseInstance, catalogEntryStub)
  const { factory } = makeFakeManagerFactory({
    open: () => Promise.reject(new Error('ECONNREFUSED tcp://localhost:9999')),
  })
  try {
    await testInstance(prisma, 'org-1', baseInstance.id, { probeUserId: PROBE_USER_ID, managerFactory: factory })
  } catch {
    // expected — PROBE_FAILED
  }
  assert.equal(updates.length, 1)
  const data = updates[0]?.data as { lastError?: unknown }
  assert.equal(typeof data.lastError, 'string')
  assert.match(data.lastError as string, /ECONNREFUSED tcp:\/\/localhost:9999/)
})

test('testInstance clears lastError on a successful probe', async () => {
  // Simulate a recovered server: the row currently has a stale lastError from
  // a previous failure. The successful probe must overwrite it with null.
  const stale: McpInstanceRow = {
    ...baseInstance,
    lifecycleState: 'error',
    healthFailureCount: 3,
    lastError: 'previously: 401 unauthorized',
  }
  const { prisma, updates } = makeStubPrisma(stale, catalogEntryStub)
  const { factory } = makeFakeManagerFactory({ listTools: () => [] })
  await testInstance(prisma, 'org-1', stale.id, { probeUserId: PROBE_USER_ID, managerFactory: factory })
  assert.equal(updates.length, 1)
  const data = updates[0]?.data as { lastError?: unknown }
  assert.equal(data.lastError, null)
})

test('refreshInstance persists lastError when the probe fails', async () => {
  // Custom prisma stub matching the shape used by `refreshInstance returns
  // the updated row (lifecycleState=error) on probe failure`, but with a
  // failure row that carries the populated lastError too.
  const failedRow: McpInstanceRow = {
    ...baseInstance,
    lifecycleState: 'error',
    healthFailureCount: 1,
    healthLastCheckedAt: new Date(),
    lastError: '502 Bad Gateway',
  }
  const updates: RecordedUpdate[] = []
  const tx = {
    $queryRaw: async () => [{ id: baseInstance.id }],
    mcpServerInstance: {
      findFirst: async () => baseInstance,
      findUnique: async () => ({ ...baseInstance, catalogEntry: catalogEntryStub }),
      update: async (args: RecordedUpdate) => { updates.push(args); return failedRow },
    },
    mcpCatalogEntry: { findFirst: async () => catalogEntryStub },
    mcpServerCredentialOverride: { findUnique: async () => null },
  }
  const prisma = {
    mcpServerInstance: {
      findFirst: async () => failedRow,
      findUnique: async () => ({ ...baseInstance, catalogEntry: catalogEntryStub }),
      update: async (args: RecordedUpdate): Promise<McpInstanceRow> => {
        updates.push(args)
        return failedRow
      },
    },
    mcpServerCredentialOverride: {
      findUnique: async () => null,
    },
    mcpCatalogEntry: {
      findFirst: async () => catalogEntryStub,
    },
    $transaction: async (fn: (tx: unknown) => Promise<unknown>) => fn(tx),
  } as unknown as Parameters<typeof refreshInstance>[0]

  const { factory } = makeFakeManagerFactory({
    listTools: () => Promise.reject(new Error('502 Bad Gateway')),
  })
  const result = await refreshInstance(prisma, 'org-1', baseInstance.id, { probeUserId: PROBE_USER_ID, managerFactory: factory })
  assert.equal(result.lifecycleState, 'error')
  assert.equal(result.lastError, '502 Bad Gateway')
  assert.equal(updates.length, 1)
  const data = updates[0]?.data as { lastError?: unknown }
  assert.match(data.lastError as string, /502 Bad Gateway/)
})
