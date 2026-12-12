import assert from 'node:assert/strict'
import test from 'node:test'
import { McpAuthError, type McpToolDescriptor } from '@nessie/mcp-client'
import type { McpInstanceRow } from '../src/index.js'
import {
  MCP_INSTANCE_ERROR_CODES, McpInstanceError, descriptorDiffersFromEntry,
  healthcheckInstance, refreshInstance,
  testInstance,
} from '../src/index.js'
import {
  PROBE_USER_ID, baseInstance, makeFakeManagerFactory,
  makeStubPrisma, catalogEntryStub, type StubRegistryEntry,
} from './mcp-instance-fixture.js'

// ─── healthcheckInstance (task #20) ─────────────────────────────────────────
//
// healthcheck reuses `probeConnection` but performs ZERO db writes — admins
// can poll it to surface live latency without moving `healthFailureCount`.

test('healthcheckInstance reports healthy=true with latencyMs on a clean probe', async () => {
  const { prisma, updates } = makeStubPrisma(baseInstance, catalogEntryStub)
  const { factory } = makeFakeManagerFactory({ listTools: () => [] })
  const result = await healthcheckInstance(prisma, 'org-1', baseInstance.id, { probeUserId: PROBE_USER_ID, managerFactory: factory })
  assert.equal(result.healthy, true)
  assert.equal(typeof result.latencyMs, 'number')
  assert.ok(result.latencyMs >= 0)
  assert.equal(result.lastError, undefined)
  // Critical: no db writes on healthcheck.
  assert.equal(updates.length, 0)
})

test('healthcheckInstance reports healthy=false with lastError on probe failure', async () => {
  const { prisma, updates } = makeStubPrisma(baseInstance, catalogEntryStub)
  const { factory } = makeFakeManagerFactory({
    listTools: () => Promise.reject(new Error('connection refused')),
  })
  const result = await healthcheckInstance(prisma, 'org-1', baseInstance.id, { probeUserId: PROBE_USER_ID, managerFactory: factory })
  assert.equal(result.healthy, false)
  assert.match(result.lastError ?? '', /connection refused/)
  assert.equal(updates.length, 0)
})

test('healthcheckInstance throws NOT_FOUND when the instance does not exist', async () => {
  const prisma = {
    mcpServerInstance: { findFirst: async () => null },
  } as unknown as Parameters<typeof healthcheckInstance>[0]
  let thrown: unknown
  try {
    await healthcheckInstance(prisma, 'org-1', 'missing', { probeUserId: PROBE_USER_ID })
  } catch (error) {
    thrown = error
  }
  assert.ok(thrown instanceof McpInstanceError)
  assert.equal(
    (thrown as McpInstanceError).code,
    MCP_INSTANCE_ERROR_CODES.NOT_FOUND,
  )
})

// ─── refreshInstance (task #20) ─────────────────────────────────────────────
//
// refresh ≈ testInstance but tolerates probe failures — instead of throwing
// PROBE_FAILED (which the test route maps to 502) it returns the updated
// instance row with `lifecycleState=error` so the admin UI can render
// state-change without an HTTP error round-trip.

test('refreshInstance re-projects discovered tools on a successful probe', async () => {
  const { prisma, transactionRan } = makeStubPrisma(baseInstance, catalogEntryStub)
  const descriptors: McpToolDescriptor[] = [
    { name: 'a', inputSchema: {} },
    { name: 'b', inputSchema: {} },
  ]
  const { factory } = makeFakeManagerFactory({ listTools: () => descriptors })
  const result = await refreshInstance(prisma, 'org-1', baseInstance.id, { probeUserId: PROBE_USER_ID, managerFactory: factory })
  assert.equal(result.lifecycleState, 'active')
  assert.equal(transactionRan.value, true)
})

test('refreshInstance returns the updated row (lifecycleState=error) on probe failure', async () => {
  // The capture/settlement transactions see the original binding; the
  // refresh fallback reads the post-failure row.
  const failedRow: McpInstanceRow = {
    ...baseInstance,
    lifecycleState: 'error',
    healthFailureCount: 1,
    healthLastCheckedAt: new Date(),
  }
  const tx = {
    $queryRaw: async () => [{ id: baseInstance.id }],
    mcpServerInstance: {
      findFirst: async () => baseInstance,
      findUnique: async () => ({ ...baseInstance, catalogEntry: catalogEntryStub }),
      update: async () => failedRow,
    },
    mcpCatalogEntry: { findFirst: async () => catalogEntryStub },
    mcpServerCredentialOverride: { findUnique: async () => null },
  }
  const prisma = {
    mcpServerInstance: {
      findFirst: async () => failedRow,
      findUnique: async () => ({ ...baseInstance, catalogEntry: catalogEntryStub }),
      update: async () => failedRow,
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
  assert.equal(result.healthFailureCount, 1)
})

test('refreshInstance returns the updated row after a typed rejected credential', async () => {
  const { prisma, updates } = makeStubPrisma(baseInstance, catalogEntryStub)
  const { factory } = makeFakeManagerFactory({
    listTools: () => Promise.reject(new McpAuthError('rejected', { statusCode: 401 })),
  })
  await refreshInstance(prisma, 'org-1', baseInstance.id,
    { probeUserId: PROBE_USER_ID, managerFactory: factory })
  // This stub records the update but returns its original outer read. The
  // typed failure must still be handled as a refreshable probe outcome.
  assert.equal((updates[0]?.data as { lifecycleState?: string }).lifecycleState, 'error')
})

test('refreshInstance still surfaces non-probe errors (e.g. NOT_FOUND)', async () => {
  const prisma = {
    mcpServerInstance: { findFirst: async () => null },
    $transaction: async (fn: (tx: unknown) => Promise<unknown>) => fn({
      $queryRaw: async () => [],
      mcpServerInstance: { findFirst: async () => null },
    }),
  } as unknown as Parameters<typeof refreshInstance>[0]
  let thrown: unknown
  try {
    await refreshInstance(prisma, 'org-1', 'missing', { probeUserId: PROBE_USER_ID })
  } catch (error) {
    thrown = error
  }
  assert.ok(thrown instanceof McpInstanceError)
  assert.equal(
    (thrown as McpInstanceError).code,
    MCP_INSTANCE_ERROR_CODES.NOT_FOUND,
  )
})

// ─── descriptorDiffersFromEntry (task #18) ──────────────────────────────────
//
// Unit-level checks for the diff predicate that decides whether a re-probe
// has to bounce an approved registry entry back to `pending_review`.

test('descriptorDiffersFromEntry returns false for an identical descriptor', () => {
  const drifted = descriptorDiffersFromEntry(
    {
      name: 'echo',
      title: 'Echo',
      description: 'returns input',
      inputSchema: { type: 'object', properties: { msg: { type: 'string' } } },
      outputSchema: { type: 'object' },
    },
    {
      label: 'Echo',
      description: 'returns input',
      inputSchema: { type: 'object', properties: { msg: { type: 'string' } } },
      outputSchema: { type: 'object' },
    },
  )
  assert.equal(drifted, false)
})

test('descriptorDiffersFromEntry ignores key order in JSON schemas', () => {
  const drifted = descriptorDiffersFromEntry(
    {
      name: 'echo',
      inputSchema: {
        type: 'object',
        properties: { a: { type: 'string' }, b: { type: 'number' } },
      },
    },
    {
      label: 'echo',
      description: '',
      // Same shape, reversed property order.
      inputSchema: {
        properties: { b: { type: 'number' }, a: { type: 'string' } },
        type: 'object',
      },
      outputSchema: null,
    },
  )
  assert.equal(drifted, false)
})

test('descriptorDiffersFromEntry returns true when label changes', () => {
  const drifted = descriptorDiffersFromEntry(
    { name: 'echo', title: 'Echo v2', inputSchema: {} },
    { label: 'Echo', description: '', inputSchema: {}, outputSchema: null },
  )
  assert.equal(drifted, true)
})

test('descriptorDiffersFromEntry returns true when description changes', () => {
  const drifted = descriptorDiffersFromEntry(
    { name: 'echo', description: 'now with feeling', inputSchema: {} },
    { label: 'echo', description: 'returns input', inputSchema: {}, outputSchema: null },
  )
  assert.equal(drifted, true)
})

test('descriptorDiffersFromEntry returns true when inputSchema changes', () => {
  const drifted = descriptorDiffersFromEntry(
    { name: 'echo', inputSchema: { type: 'object', required: ['msg'] } },
    { label: 'echo', description: '', inputSchema: { type: 'object' }, outputSchema: null },
  )
  assert.equal(drifted, true)
})

test('descriptorDiffersFromEntry returns true when outputSchema changes', () => {
  const drifted = descriptorDiffersFromEntry(
    { name: 'echo', inputSchema: {}, outputSchema: { type: 'string' } },
    { label: 'echo', description: '', inputSchema: {}, outputSchema: null },
  )
  assert.equal(drifted, true)
})

// ─── testInstance re-probe drift → pending_review (task #18) ────────────────
//
// On re-probe the projection must:
//   - leave `status` untouched on entries that match the new descriptor
//   - flip `status` to pending_review on entries whose label / description /
//     inputSchema / outputSchema diverged from what was approved
//   - flip `status` to pending_review on entries whose upstream tool has
//     disappeared from `tools/list` (kept enabled so dispatch stays loud)

test('testInstance leaves status untouched when descriptors are identical to existing entries', async () => {
  const existing: StubRegistryEntry = {
    id: 'entry-1',
    toolId: 'mcp:instance-1:echo',
    label: 'Echo',
    description: 'returns input',
    inputSchema: { type: 'object' },
    outputSchema: null,
  }
  const { prisma, upserts, updateManys } = makeStubPrisma(baseInstance, catalogEntryStub, {
    existingEntries: [existing],
  })
  const { factory } = makeFakeManagerFactory({
    listTools: () => [
      {
        name: 'echo',
        title: 'Echo',
        description: 'returns input',
        inputSchema: { type: 'object' },
      },
    ],
  })

  await testInstance(prisma, 'org-1', baseInstance.id, { probeUserId: PROBE_USER_ID, managerFactory: factory })

  assert.equal(upserts.length, 1)
  // Identical descriptor → upsert.update must NOT carry a status field.
  assert.equal('status' in upserts[0]!.update, false)
  // No tools were removed → no updateMany sweep.
  assert.equal(updateManys.length, 0)
})

test('testInstance flips status to pending_review when descriptor schema drifted', async () => {
  const existing: StubRegistryEntry = {
    id: 'entry-1',
    toolId: 'mcp:instance-1:echo',
    label: 'Echo',
    description: 'returns input',
    inputSchema: { type: 'object' },
    outputSchema: null,
  }
  const { prisma, upserts } = makeStubPrisma(baseInstance, catalogEntryStub, {
    existingEntries: [existing],
  })
  const { factory } = makeFakeManagerFactory({
    listTools: () => [
      {
        name: 'echo',
        title: 'Echo',
        description: 'returns input',
        // inputSchema gained a required field — material drift.
        inputSchema: { type: 'object', required: ['msg'] },
      },
    ],
  })

  await testInstance(prisma, 'org-1', baseInstance.id, { probeUserId: PROBE_USER_ID, managerFactory: factory })

  assert.equal(upserts.length, 1)
  assert.equal(upserts[0]!.update.status, 'pending_review')
})

test('testInstance flips status when descriptor label or description drifted', async () => {
  const existing: StubRegistryEntry = {
    id: 'entry-1',
    toolId: 'mcp:instance-1:echo',
    label: 'Echo',
    description: 'old description',
    inputSchema: {},
    outputSchema: null,
  }
  const { prisma, upserts } = makeStubPrisma(baseInstance, catalogEntryStub, {
    existingEntries: [existing],
  })
  const { factory } = makeFakeManagerFactory({
    listTools: () => [
      { name: 'echo', title: 'Echo', description: 'new description', inputSchema: {} },
    ],
  })

  await testInstance(prisma, 'org-1', baseInstance.id, { probeUserId: PROBE_USER_ID, managerFactory: factory })

  assert.equal(upserts.length, 1)
  assert.equal(upserts[0]!.update.status, 'pending_review')
})

test('testInstance flips removed-tool entries to pending_review via updateMany sweep', async () => {
  const surviving: StubRegistryEntry = {
    id: 'entry-keep',
    toolId: 'mcp:instance-1:echo',
    label: 'Echo',
    description: '',
    inputSchema: {},
    outputSchema: null,
  }
  const removed: StubRegistryEntry = {
    id: 'entry-removed',
    toolId: 'mcp:instance-1:ghost',
    label: 'Ghost',
    description: 'no longer exposed',
    inputSchema: {},
    outputSchema: null,
  }
  const { prisma, upserts, updateManys } = makeStubPrisma(baseInstance, catalogEntryStub, {
    existingEntries: [surviving, removed],
  })
  const { factory } = makeFakeManagerFactory({
    // Only `echo` is reported now — `ghost` has vanished from the server.
    listTools: () => [{ name: 'echo', title: 'Echo', inputSchema: {} }],
  })

  await testInstance(prisma, 'org-1', baseInstance.id, { probeUserId: PROBE_USER_ID, managerFactory: factory })

  // One upsert for the surviving tool, identical → no status flip.
  assert.equal(upserts.length, 1)
  assert.equal('status' in upserts[0]!.update, false)
  // One updateMany sweeping the ghost entry into pending_review.
  assert.equal(updateManys.length, 1)
  assert.deepEqual(updateManys[0]!.where, { id: { in: ['entry-removed'] } })
  assert.equal(updateManys[0]!.data.status, 'pending_review')
})

test('testInstance skips the removal sweep when every existing entry is still present', async () => {
  const existing: StubRegistryEntry = {
    id: 'entry-1',
    toolId: 'mcp:instance-1:echo',
    label: 'Echo',
    description: '',
    inputSchema: {},
    outputSchema: null,
  }
  const { prisma, updateManys } = makeStubPrisma(baseInstance, catalogEntryStub, {
    existingEntries: [existing],
  })
  const { factory } = makeFakeManagerFactory({
    listTools: () => [{ name: 'echo', title: 'Echo', inputSchema: {} }],
  })

  await testInstance(prisma, 'org-1', baseInstance.id, { probeUserId: PROBE_USER_ID, managerFactory: factory })
  assert.equal(updateManys.length, 0)
})
