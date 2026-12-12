import type { McpClientManager, McpConnectionId } from '@nessie/mcp-client'
import type { PrismaClient } from '@prisma/client'
import type { McpInstanceRow, ManagerFactory } from '../src/index.js'
import { catalogPurposeFixture } from './catalog-purpose-fixture.js'

export const PROBE_USER_ID = 'probe-user-1'

export const baseInstance: McpInstanceRow = {
  id: 'instance-1',
  catalogEntryId: 'catalog-1',
  organizationId: 'org-1',
  scopeType: 'organization',
  scopeId: 'org-1',
  credentialRef: null,
  transportConfig: {},
  discoveredTools: [],
  lifecycleState: 'pending_setup',
  healthLastCheckedAt: null,
  healthFailureCount: 0,
  lastError: null,
  installedBy: 'actor-1',
  createdAt: new Date(),
  updatedAt: new Date(),
}

type FakeManagerSpec = {
  open?: () => Promise<McpConnectionId> | McpConnectionId
  listTools?: () => Promise<unknown> | unknown
  close?: () => Promise<void> | void
  closeAll?: () => Promise<void> | void
}

export const makeFakeManagerFactory = (
  spec: FakeManagerSpec,
): { factory: ManagerFactory; calls: { closed: number; closedAll: number } } => {
  const calls = { closed: 0, closedAll: 0 }
  const factory: ManagerFactory = () =>
    ({
      open: async () => {
        if (spec.open) return (await spec.open()) as McpConnectionId
        return 'fake-conn-id' as McpConnectionId
      },
      listTools: async () => {
        if (spec.listTools) return (await spec.listTools()) as McpToolDescriptor[]
        return []
      },
      close: async () => {
        calls.closed += 1
        if (spec.close) await spec.close()
      },
      closeAll: async () => {
        calls.closedAll += 1
        if (spec.closeAll) await spec.closeAll()
      },
    }) as unknown as McpClientManager
  return { factory, calls }
}

export type RecordedUpdate = { where: { id: string }; data: Record<string, unknown> }

export type StubRegistryEntry = {
  id: string
  toolId: string
  label: string
  description: string
  inputSchema: unknown
  outputSchema: unknown
}

export type RecordedUpsert = {
  where: { scopeKey_toolId: { scopeKey: string; toolId: string } }
  create: Record<string, unknown>
  update: Record<string, unknown>
}

export type RecordedUpdateMany = {
  where: Record<string, unknown>
  data: Record<string, unknown>
}

export const makeStubPrisma = (
  instance: McpInstanceRow,
  catalogEntry: { authMethod: string; authConfig: unknown; defaultTransportConfig: unknown },
  options: { existingEntries?: StubRegistryEntry[]; liveInstance?: () => McpInstanceRow } = {},
): {
  prisma: PrismaClient
  updates: RecordedUpdate[]
  upserts: RecordedUpsert[]
  updateManys: RecordedUpdateMany[]
  transactionRan: { value: boolean }
  purpose: ReturnType<typeof catalogPurposeFixture>
} => {
  const updates: RecordedUpdate[] = []
  const upserts: RecordedUpsert[] = []
  const updateManys: RecordedUpdateMany[] = []
  const transactionRan = { value: false }
  const purpose = catalogPurposeFixture(instance.catalogEntryId)
  const existingEntries = options.existingEntries ?? []
  const liveInstance = () => options.liveInstance?.() ?? instance
  const tx = {
    $queryRaw: async () => [{ id: instance.id }],
    mcpServerInstance: {
      findFirst: async () => liveInstance(),
      findUnique: async () => ({ ...liveInstance(), catalogEntry }),
      update: async (args: RecordedUpdate): Promise<McpInstanceRow> => {
        updates.push(args)
        return { ...liveInstance(), ...(args.data as Partial<McpInstanceRow>) }
      },
    },
    mcpCatalogEntry: { findFirst: async () => catalogEntry, updateMany: purpose.updateMany },
    mcpServerCredentialOverride: { findUnique: async () => null },
    toolRegistryEntry: {
      findMany: async (): Promise<StubRegistryEntry[]> => existingEntries,
      upsert: async (args: RecordedUpsert) => {
        upserts.push(args)
        return {}
      },
      updateMany: async (args: RecordedUpdateMany) => {
        updateManys.push(args)
        return { count: 0 }
      },
    },
  }
  const prisma = {
    mcpServerInstance: {
      findFirst: async () => instance,
      findUnique: async () => ({ ...instance, catalogEntry }),
      update: async (args: RecordedUpdate): Promise<McpInstanceRow> => {
        updates.push(args)
        return { ...instance, ...(args.data as Partial<McpInstanceRow>) }
      },
    },
    mcpServerCredentialOverride: {
      findUnique: async () => null,
    },
    mcpCatalogEntry: {
      findFirst: async () => catalogEntry,
    },
    $transaction: async <T>(fn: (txArg: typeof tx) => Promise<T>): Promise<T> => {
      transactionRan.value = true
      return fn(tx)
    },
  }
  return {
    prisma: prisma as unknown as PrismaClient,
    updates,
    upserts,
    updateManys,
    transactionRan,
    purpose,
  }
}

export const catalogEntryStub = {
  authMethod: 'none',
  authConfig: { method: 'none' },
  defaultTransportConfig: { transport: 'http', url: 'https://93.184.216.34/mcp' },
}
