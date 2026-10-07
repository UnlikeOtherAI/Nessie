import {
  fingerprintMcpToolDescriptor,
  isMcpRegistryRowExposed,
  loadMcpRunScopeContext,
  mcpToolDescriptorAnnotationsFromMetadata,
} from '@nessie/mcp-manage'
import type { PrismaClient } from '@prisma/client'
import type { AuthorizedActionContext, McpCatalogAuthMethod } from '@nessie/schemas'

import { isManagedDeepCrmCatalog } from './deepcrm-transport.js'
import { isManagedDeepWaterCatalog } from './deepwater-ledger-transport.js'

/**
 * A connector tool's registry row as the run's toolset reads it, and the
 * facts every consumer derives from it the same way: the name the server
 * knows the tool by, the descriptor fingerprint a grant pins, whether it is a
 * managed first-party product's row, and the row as it stands now for the
 * dispatch's fresh re-check.
 */

export type RegistryRow = {
  id: string
  toolId: string
  label: string
  description: string
  inputSchema: unknown
  outputSchema: unknown
  transportConfig: unknown
  metadata: unknown
  grants: Array<{ agentId: string | null; config: unknown; state: string }>
  mcpInstanceId: string | null
  mcpInstance: {
    credentialRef: string | null
    scopeType: string
    scopeId: string
    transportConfig: unknown
    catalogueRevision?: string | null
    catalogEntry: {
      purposeDescriptor?: unknown
      label: string
      name: string
      /** Null for an instance-wide entry, which no tenant can author. */
      organizationId: string | null
      visibility: string
      integratedProducts: Array<{ slug: string }>
      authMethod: McpCatalogAuthMethod
      authConfig: unknown
      defaultTransportConfig: unknown
    }
  } | null
}

export const stringRecord = (value: unknown): Record<string, unknown> =>
  value && typeof value === 'object' && !Array.isArray(value) ? value as Record<string, unknown> : {}

export const isManagedDeepWaterRow = (row: RegistryRow): boolean =>
  Boolean(
    row.mcpInstance
    && isManagedDeepWaterCatalog(row.mcpInstance.catalogEntry),
  )

export const isManagedDeepCrmRow = (row: RegistryRow): boolean =>
  Boolean(row.mcpInstance && isManagedDeepCrmCatalog(row.mcpInstance.catalogEntry))

export const extractOriginalToolName = (row: RegistryRow): string | null => {
  const tc = stringRecord(row.transportConfig)
  if (typeof tc.toolName === 'string' && tc.toolName.length > 0) {
    return tc.toolName
  }
  // Fallback: toolId is `mcp:${instanceId}:${toolName}` — take everything after the last `:`.
  const idx = row.toolId.lastIndexOf(':')
  if (idx >= 0 && idx < row.toolId.length - 1) {
    return row.toolId.slice(idx + 1)
  }
  return null
}

export const descriptorFingerprint = (row: RegistryRow, originalToolName: string): string =>
  fingerprintMcpToolDescriptor({
    annotations: mcpToolDescriptorAnnotationsFromMetadata(row.metadata),
    description: row.description, inputSchema: row.inputSchema,
    name: originalToolName, outputSchema: row.outputSchema,
  })

export const selectedCredentialScope = (instance: { scopeType: string; scopeId: string }) => ({
  expectedInstanceScope: { scopeType: instance.scopeType, scopeId: instance.scopeId },
  channelId: instance.scopeType === 'channel' ? instance.scopeId : null,
  teamId: instance.scopeType === 'team' ? instance.scopeId : null,
  projectId: instance.scopeType === 'project' ? instance.scopeId : null,
})


/** The row selection, with the grants of this agent only. */
export const mcpRegistryRowSelect = (agentId: string) => ({
  id: true,
  toolId: true,
  label: true,
  description: true,
  inputSchema: true,
  outputSchema: true,
  transportConfig: true,
  metadata: true,
  grants: {
    where: { agentId, roleId: null, state: 'allowed' },
    select: { agentId: true, config: true, state: true },
  },
  mcpInstanceId: true,
  mcpInstance: {
    select: {
      credentialRef: true, scopeType: true, scopeId: true, transportConfig: true, catalogueRevision: true,
      catalogEntry: { select: { label: true, name: true, organizationId: true, visibility: true,
        purposeDescriptor: true,
        integratedProducts: { select: { slug: true } }, authMethod: true,
        authConfig: true, defaultTransportConfig: true } },
    },
  },
} as const)

/**
 * The row as it stands now, against the one the run was offered: still the
 * same tool (`current`), and still this agent's to call (`exposed`). An
 * already loaded schema is never an authorization cache.
 */
export const loadFreshRegistryRow = async (
  prisma: PrismaClient,
  scope: {
    organizationId: string
    actorContext: AuthorizedActionContext
    runtimeContext: Parameters<typeof loadMcpRunScopeContext>[2] & { agentId: string }
    select: ReturnType<typeof mcpRegistryRowSelect>
  },
  expected: { registryEntryId: string; tool: string; fingerprint: string },
) => {
  const [freshRows, freshAgent, freshScope] = await Promise.all([
    prisma.toolRegistryEntry.findMany({
      where: { id: expected.registryEntryId, organizationId: scope.organizationId,
        handlerKind: 'mcp', enabled: true, status: 'active' },
      select: scope.select,
    }),
    prisma.agent.findUnique({ where: { id: scope.runtimeContext.agentId },
      select: { toolPolicy: true } }),
    loadMcpRunScopeContext(prisma, scope.actorContext, scope.runtimeContext),
  ])
  const fresh = (freshRows as unknown as RegistryRow[]).find(
    (row) => row.id === expected.registryEntryId,
  )
  const freshPolicy = freshAgent?.toolPolicy && typeof freshAgent.toolPolicy === 'object'
    ? freshAgent.toolPolicy as Record<string, boolean> : null
  const instance = fresh?.mcpInstance
  const current = Boolean(fresh && instance && freshAgent
    && extractOriginalToolName(fresh) === expected.tool
    && descriptorFingerprint(fresh, expected.tool) === expected.fingerprint)
  const exposed = Boolean(current && fresh && instance && isMcpRegistryRowExposed(freshPolicy, fresh.id,
    instance, freshScope, fresh.metadata, fresh.grants, scope.runtimeContext.agentId, expected.fingerprint))
  return { fresh, freshScope, current, exposed }
}
