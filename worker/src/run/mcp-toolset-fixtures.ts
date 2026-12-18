import type { PrismaClient } from '@prisma/client'
import type { AuthorizedActionContext } from '@nessie/schemas'
import {
  fingerprintMcpToolDescriptor,
  MCP_TOOL_DESCRIPTOR_ANNOTATIONS_METADATA_KEY,
  mcpToolDescriptorAnnotationsFromMetadata,
} from '@nessie/mcp-manage'

export type McpToolGrantSeed = {
  agentId?: string | null
  config: unknown
  roleId?: string | null
  state?: string
}

export type RowSeed = {
  accountLabel?: string
  annotations?: Record<string, unknown>
  authConfig?: unknown
  authMethod?: 'api_key' | 'bearer' | 'basic' | 'oauth2' | 'none'
  catalogEntryId?: string
  fullToolset?: boolean
  catalogName?: string
  catalogVisibility?: string
  credentialRef?: string | null
  /** The catalogue entry's default transport; a remote HTTP endpoint unless given. */
  defaultTransportConfig?: unknown
  description?: string
  grants?: McpToolGrantSeed[]
  id: string
  instanceCreatedAt?: Date
  inputSchema?: Record<string, unknown>
  /** The connection's own transport config (a first-party connection's organisation). */
  instanceTransportConfig?: unknown
  integratedProductSlugs?: string[]
  /** Projection facts beside the annotations, such as a first-party tool's class. */
  metadata?: Record<string, unknown>
  outputSchema?: Record<string, unknown> | null
  requiresExplicitGrant?: boolean
  scopeId: string
  scopeType: string
  toolName: string
}

const metadataFor = (row: RowSeed): Record<string, unknown> =>
  ({
    ...row.metadata,
    ...(row.requiresExplicitGrant ? { requiresExplicitGrant: true } : {}),
    [MCP_TOOL_DESCRIPTOR_ANNOTATIONS_METADATA_KEY]: row.annotations ?? {},
  })

export const descriptorFingerprintForRow = (row: RowSeed): string =>
  fingerprintMcpToolDescriptor({
    annotations: mcpToolDescriptorAnnotationsFromMetadata(metadataFor(row)),
    description: row.description ?? '',
    inputSchema: row.inputSchema ?? { type: 'object' },
    name: row.toolName,
    outputSchema: row.outputSchema ?? null,
  })

export const currentAllowedGrantFor = (
  row: RowSeed,
  agentId = 'agent-1',
): McpToolGrantSeed => ({
  agentId,
  config: { descriptorFingerprint: descriptorFingerprintForRow(row) },
  state: 'allowed',
})

export const makeMcpPrisma = (
  rows: RowSeed[],
  options: {
    agentPolicy?: () => Record<string, boolean> | null
    accessibleTeamIds?: string[]
    accessibleProjectIds?: string[]
    accessibleChannelIds?: string[]
    credentialOverrideRef?: string
    credentialOverrideUserId?: string
    onConnectorUsage?: (data: Record<string, unknown>) => void
    onCredentialOverrideLookup?: () => void
    onCredentialInstanceLookup?: () => void
  } = {},
): PrismaClient => {
  return {
    // An organisation with no UOA binding: live entitlements are the local rows.
    organization: { findUnique: async () => ({ externalOrgId: null }) },
    user: { findUnique: async () => ({ uoaSub: null }) },
    organizationMember: {
      findUnique: async () => ({ role: 'member', deactivatedAt: null }),
      findFirst: async () => ({ id: 'member-1', role: 'member', deactivatedAt: null }),
    },
    teamMember: { findMany: async () => (options.accessibleTeamIds ?? ['team-1'])
      .map((teamId) => ({ teamId })) },
    guestSetup: { count: async () => 0 },
    projectMember: { findMany: async () => (options.accessibleProjectIds ?? ['project-1'])
      .map((projectId) => ({ projectId })) },
    channelMember: { findMany: async () => (options.accessibleChannelIds ?? ['channel-1'])
      .map((channelId) => ({ channelId })) },
    toolRegistryEntry: {
      findMany: async (args: unknown) => {
        const rowWhere = (args as { where?: { id?: string; enabled?: boolean; status?: string } }).where
        const grantWhere = (args as {
          select?: { grants?: { where?: { agentId?: string; roleId?: null; state?: string } } }
        }).select?.grants?.where
        return rows.filter((row) => !rowWhere?.id || row.id === rowWhere.id).map((row) => ({
          id: row.id,
          toolId: `mcp:inst-${row.id}:${row.toolName}`,
          label: row.toolName,
          description: row.description ?? '',
          inputSchema: row.inputSchema ?? { type: 'object' },
          outputSchema: row.outputSchema ?? null,
          transportConfig: {
            transport: 'mcp',
            serverId: `inst-${row.id}`,
            toolName: row.toolName,
          },
          metadata: metadataFor(row),
          grants: (row.grants ?? [])
            .filter((grant) =>
              (!grantWhere?.agentId || grant.agentId === grantWhere.agentId)
              && (grantWhere?.roleId === undefined
                || (grant.roleId ?? null) === grantWhere.roleId)
              && (!grantWhere?.state || (grant.state ?? 'allowed') === grantWhere.state))
            .map((grant) => ({
              agentId: grant.agentId ?? 'agent-1',
              config: grant.config,
              state: grant.state ?? 'allowed',
            })),
          mcpInstanceId: `inst-${row.id}`,
          mcpInstance: {
            accountLabel: row.accountLabel ?? null,
            catalogEntryId: row.catalogEntryId,
            createdAt: row.instanceCreatedAt ?? new Date(0),
            fullToolset: row.fullToolset ?? false,
            credentialRef: row.credentialRef ?? null,
            scopeType: row.scopeType,
            scopeId: row.scopeId,
            transportConfig: row.instanceTransportConfig ?? {},
            catalogEntry: {
              label: row.catalogName ?? 'Example',
              name: row.catalogName ?? 'example',
              visibility: row.catalogVisibility ?? 'private',
              integratedProducts: (row.integratedProductSlugs ?? []).map(
                (slug) => ({ slug }),
              ),
              authMethod: row.authMethod ?? 'none',
              authConfig: row.authConfig ?? { method: 'none' },
              defaultTransportConfig: row.defaultTransportConfig ?? {
                transport: 'http',
                url: 'https://mcp.example.com/mcp',
              },
            },
          },
        }))
      },
    },
    agent: { findUnique: async () => ({ toolPolicy: options.agentPolicy?.() ?? null }) },
    mcpServerInstance: {
      findMany: async () => [],
      findUnique: async ({ where }: { where: { id: string } }) => {
        options.onCredentialInstanceLookup?.()
        const row = rows.find((candidate) => `inst-${candidate.id}` === where.id)
        return {
          id: where.id,
          credentialRef: row?.credentialRef ?? null,
          scopeId: row?.scopeId ?? 'org-1',
          scopeType: row?.scopeType ?? 'organization',
          catalogEntry: {
            authMethod: row?.authMethod ?? 'none',
            authConfig: row?.authConfig ?? { method: 'none' },
          },
        }
      },
    },
    mcpServerCredentialOverride: {
      findUnique: async ({ where }: {
        where: { instanceId_principalType_principalId: { principalId: string } }
      }) => {
        options.onCredentialOverrideLookup?.()
        return options.credentialOverrideRef
          && (!options.credentialOverrideUserId
            || where.instanceId_principalType_principalId.principalId
              === options.credentialOverrideUserId)
          ? { credentialRef: options.credentialOverrideRef }
          : null
      },
    },
    connectorUsageEvent: {
      create: async ({ data }: { data: Record<string, unknown> }) => {
        options.onConnectorUsage?.(data)
        return {}
      },
    },
  } as unknown as PrismaClient
}

export const mcpActorContext = (overrides: {
  effectiveUserId?: string | null
  projectId?: string | null
  teamId?: string | null
} = {}): AuthorizedActionContext =>
  ({
    actor: { actorType: 'agent', actorId: 'agent-1', roles: [] },
    tenant: {
      organizationId: 'org-1',
      projectId: overrides.projectId ?? 'project-1',
      teamId: overrides.teamId ?? 'team-1',
    },
    actionContext: {
      effectiveUserId: overrides.effectiveUserId ?? 'user-1',
    },
  }) as unknown as AuthorizedActionContext
