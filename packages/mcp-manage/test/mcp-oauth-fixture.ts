import crypto from 'node:crypto'

import type {
  McpClientManager,
  McpConnectionId,
  McpToolDescriptor,
} from '@nessie/mcp-client'
import type { AuthorizedActionContext } from '@nessie/schemas'
import type { PrismaClient } from '@prisma/client'

import type { McpCatalogEntryRow, McpInstanceRow } from '../src/index.js'
import {
  completeOAuth as completeOAuthImpl,
  startOAuth as startOAuthImpl,
  type ManagerFactory,
  type SecretStore,
} from '../src/index.js'
import { localOAuthStanding } from './oauth-local-authority-fixture.js'

/**
 * The OAuth handshake's test doubles, shared by `mcp-oauth.test.ts` and
 * `api-app-oauth.test.ts`: a fixed organisation and person, a Prisma stub
 * answering the reads and writes a start and a callback make, and a vault
 * that keeps what it is given.
 */

export const ORG_A = '00000000-0000-4000-8000-00000000000a'
export const TEAM_A = '00000000-0000-4000-8000-00000000000d'
export const USER_A = '00000000-0000-4000-8000-00000000000c'
export const CIMD_URL = 'https://api.example/.well-known/oauth-client'
export const MCP_ENDPOINT = 'https://93.184.216.34/mcp'
export const publicResolver = async (): Promise<string[]> => ['93.184.216.34']

export const unitSecrets = new Map<string, string>()
export const unitStore: SecretStore = { put: async input => {
  const ref = `secret_unit_${crypto.randomUUID()}`
  unitSecrets.set(ref, input.accessToken)
  return ref
} }
export const startOAuth: typeof startOAuthImpl = input => startOAuthImpl({ ...input,
  secretStore: input.secretStore ?? unitStore,
})
export const completeOAuth: typeof completeOAuthImpl = input => completeOAuthImpl({ ...input,
  secretResolver: { resolve: async ref => unitSecrets.get(ref)
    ?? await input.secretResolver?.resolve(ref) ?? null },
})

/**
 * A probe that never opens a socket. Every completion test needs one, because
 * storing the token is no longer the last thing `completeOAuth` does.
 */
export const offlineProbe = (
  behaviour: { descriptors?: McpToolDescriptor[]; failWith?: string } = {},
): ManagerFactory => () =>
  ({
    open: async () => 'connection-1' as McpConnectionId,
    listTools: async () => {
      if (behaviour.failWith) throw new Error(behaviour.failWith)
      return behaviour.descriptors ?? []
    },
    close: async () => undefined,
    closeAll: async () => undefined,
  }) as unknown as McpClientManager

export const actorContext: AuthorizedActionContext = {
  tenant: {
    organizationId: ORG_A,
    teamId: TEAM_A,
    organizationName: 'test-org',
  },
  actor: {
    actorId: USER_A,
    actorType: 'user',
    actorEmail: 'a@example.com',
    actorName: 'A',
  },
  actionContext: { requestId: '00000000-0000-4000-8000-00000000000e' },
} as unknown as AuthorizedActionContext

export const baseInstance: McpInstanceRow = {
  id: 'instance-1',
  catalogEntryId: 'catalog-1',
  organizationId: ORG_A,
  scopeType: 'organization',
  scopeId: ORG_A,
  credentialRef: null,
  transportConfig: {},
  discoveredTools: [],
  lifecycleState: 'pending_setup',
  healthLastCheckedAt: null,
  healthFailureCount: 0,
  installedBy: USER_A,
  createdAt: new Date(),
  updatedAt: new Date(),
}

export const oauthCatalogEntry: McpCatalogEntryRow = {
  id: 'catalog-1',
  organizationId: ORG_A,
  name: 'oauth-server',
  label: 'OAuth Server',
  description: '',
  protocol: 'http',
  authMethod: 'oauth2',
  authConfig: {
    method: 'oauth2',
    authorizationUrl: 'https://provider.example/auth',
    tokenUrl: 'https://provider.example/token',
    clientId: 'test-client-id',
    clientSecret: 'test-client-secret',
    scopes: ['read:repo'],
  },
  defaultTransportConfig: { transport: 'http', url: MCP_ENDPOINT },
  iconUrl: null,
  vendor: null,
  sourceUrl: null,
  signature: null,
  status: 'published',
  createdBy: USER_A,
  createdAt: new Date(),
  updatedAt: new Date(),
}

export const noneCatalogEntry: McpCatalogEntryRow = {
  ...oauthCatalogEntry,
  authMethod: 'none',
  authConfig: { method: 'none' },
}

export type StubOptions = {
  instance?: McpInstanceRow | null
  catalogEntry?: McpCatalogEntryRow | null
  staleBoundRequest?: boolean
}

export type CredentialUpsert = {
  instanceId: string
  principalType: string
  principalId: string
  credentialRef: string
}

export const makePrismaStub = (options: StubOptions = {}): {
  prisma: PrismaClient
  upserts: CredentialUpsert[]
  /** Every `mcpServerInstance.update` the flow wrote, in order. */
  instanceUpdates: Record<string, unknown>[]
  requestUpdates: Record<string, unknown>[]
  requestWheres: Record<string, unknown>[]
} => {
  const upserts: CredentialUpsert[] = []
  const instanceUpdates: Record<string, unknown>[] = []
  const requestUpdates: Record<string, unknown>[] = []
  const requestWheres: Record<string, unknown>[] = []
  // Mutable: the credential this flow stores has to be readable by the probe
  // that follows it. A stub answering the pre-callback row would let a probe
  // pass while resolving nothing.
  let current = options.instance === undefined ? baseInstance : options.instance
  const catalogEntry = options.catalogEntry === undefined ? oauthCatalogEntry : options.catalogEntry

  const applyUpdate = (data: Record<string, unknown>): McpInstanceRow => {
    instanceUpdates.push(data)
    const plain = { ...data }
    // `healthFailureCount: { increment: 1 }` is a Prisma atomic op, not a value.
    delete plain.healthFailureCount
    current = { ...(current ?? baseInstance), ...plain } as McpInstanceRow
    return current
  }

  const prisma = {
    ...localOAuthStanding(ORG_A, USER_A, TEAM_A),
    mcpServerInstance: {
      findMany: async () => [],
      findFirst: async () => current && { ...current, catalogEntry },
      findUnique: async () => current && { ...current, catalogEntry },
      findUniqueOrThrow: async () => current && { ...current, catalogEntry },
      update: async ({ data }: { data: Record<string, unknown> }) => applyUpdate(data),
    },
    mcpCatalogEntry: {
      // `isManagedIntegrationCatalogEntry` is the only reader that filters by
      // name; answering null there keeps these fixtures user-managed.
      findFirst: async (args: { where?: { name?: unknown } }) =>
        args?.where?.name === undefined ? catalogEntry : null,
    },
    agentAppConnectionRequest: { updateMany: async ({ data, where }: {
      data: Record<string, unknown>; where: Record<string, unknown>
    }) => {
      requestUpdates.push(data)
      requestWheres.push(where)
      return { count: 1 }
    } },
    mcpServerCredentialOverride: {
      findUnique: async (args: {
        where: { instanceId_principalType_principalId: Record<string, string> }
      }) => {
        const key = args.where.instanceId_principalType_principalId
        return (
          upserts.find(
            (row) =>
              row.instanceId === key.instanceId
              && row.principalType === key.principalType
              && row.principalId === key.principalId,
          ) ?? null
        )
      },
      upsert: async ({ create }: { create: Record<string, string> }) => {
        upserts.push({
          instanceId: create.instanceId,
          principalType: create.principalType,
          principalId: create.principalId,
          credentialRef: create.credentialRef,
        })
        return { id: 'override-1', ...create, createdAt: new Date(), updatedAt: new Date() }
      },
    },
    $transaction: async <T>(fn: (tx: unknown) => Promise<T>): Promise<T> =>
      fn({
        ...localOAuthStanding(ORG_A, USER_A, TEAM_A),
        agentAppConnectionRequest: prisma.agentAppConnectionRequest,
        $queryRaw: async (strings: TemplateStringsArray) =>
          options.staleBoundRequest && strings.join('').includes('agent_app_connection_requests')
            ? [] : [{ id: current?.id }],
        mcpCatalogEntry: {
          findFirst: async () => catalogEntry,
          updateMany: async () => ({ count: 1 }),
        },
        mcpServerInstance: {
          findMany: async () => [],
          findFirst: async () => current && { ...current, catalogEntry },
          findUnique: async () => current && { ...current, catalogEntry },
          update: async ({ data }: { data: Record<string, unknown> }) => applyUpdate(data),
          updateMany: async ({ data }: { data: Record<string, unknown> }) => {
            applyUpdate(data)
            return { count: 1 }
          },
          findUniqueOrThrow: async () => current,
        },
        mcpServerCredentialOverride: prisma.mcpServerCredentialOverride,
        toolRegistryEntry: {
          findMany: async () => [],
          upsert: async () => ({}),
          updateMany: async () => ({ count: 0 }),
        },
      }),
  }
  return { prisma: prisma as unknown as PrismaClient, upserts, instanceUpdates, requestUpdates, requestWheres }
}

