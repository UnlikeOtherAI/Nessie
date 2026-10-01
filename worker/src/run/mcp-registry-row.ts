import {
  fingerprintMcpToolDescriptor,
  isMcpRegistryRowExposed,
  loadMcpRunScopeContext,
  managedIntegrationCatalogSelect,
  mcpToolDescriptorAnnotationsFromMetadata,
  type ManagedIntegrationCatalogRecord,
} from '@nessie/mcp-manage'
import type { PrismaClient } from '@prisma/client'
import { recheckOriginalMcpExecution, type OriginalMcpCredentialUse,
  type OriginalMcpExecution } from '@nessie/runtime'
import { TeamScopeError } from '@nessie/db'
import type { AuthorizedActionContext, McpCatalogAuthMethod } from '@nessie/schemas'

import { isManagedDeepCrmCatalog } from './deepcrm-transport.js'
import { isManagedDeepWaterCatalog } from './deepwater-ledger-transport.js'
import { assertExecutionMcpCredential } from './mcp-execution-credential.js'
import { FatalToolExecutionError } from './tool-execution-errors.js'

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
    lifecycleState: string
    credentialRef: string | null
    scopeType: string
    scopeId: string
    transportConfig: unknown
    catalogEntry: ManagedIntegrationCatalogRecord & {
      label: string
      name: string
      visibility: string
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

/** Stable presentation order only; these structural facts never admit content. */
export const orderMcpRegistryRows = (rows: readonly RegistryRow[]): RegistryRow[] => {
  const key = (row: RegistryRow): string =>
    `${isManagedDeepWaterRow(row) || isManagedDeepCrmRow(row) ? 0 : 1}\u0000${row.toolId}\u0000${row.id}`
  return [...rows].sort((left, right) => {
    const a = key(left), b = key(right)
    return a < b ? -1 : a > b ? 1 : 0
  })
}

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
      lifecycleState: true, credentialRef: true, scopeType: true, scopeId: true, transportConfig: true,
      catalogEntry: { select: { ...managedIntegrationCatalogSelect, label: true, authMethod: true,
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
    execution: OriginalMcpExecution
  },
  expected: { registryEntryId: string; tool: string; fingerprint: string },
) => {
  const parents = await recheckOriginalMcpExecution(scope.execution)
  if (parents.organizationId !== scope.organizationId || parents.agentId !== scope.runtimeContext.agentId
    || parents.channelId !== scope.runtimeContext.channelId) throw new TeamScopeError()
  // Each worker query independently refreshes its original claim admission.
  // Do not race those control-source uses inside one prepared continuation.
  const freshScope = await loadMcpRunScopeContext(prisma, scope.actorContext, scope.runtimeContext, scope.execution)
  const freshRows = await prisma.toolRegistryEntry.findMany({
      where: { id: expected.registryEntryId, organizationId: scope.organizationId,
        handlerKind: 'mcp', enabled: true, status: 'active' },
      select: scope.select,
    })
  const freshAgent = await prisma.agent.findUnique({ where: { id: scope.runtimeContext.agentId },
    select: { toolPolicy: true } })
  await recheckOriginalMcpExecution(scope.execution)
  const fresh = (freshRows as unknown as RegistryRow[]).find(
    (row) => row.id === expected.registryEntryId,
  )
  const freshPolicy = freshAgent?.toolPolicy && typeof freshAgent.toolPolicy === 'object'
    ? freshAgent.toolPolicy as Record<string, boolean> : null
  const instance = fresh?.mcpInstance
  const current = Boolean(fresh && instance && instance.lifecycleState === 'active' && freshAgent
    && extractOriginalToolName(fresh) === expected.tool
    && descriptorFingerprint(fresh, expected.tool) === expected.fingerprint)
  const exposed = Boolean(current && fresh && instance && isMcpRegistryRowExposed(freshPolicy, fresh.id,
    instance, freshScope, fresh.metadata, fresh.grants, scope.runtimeContext.agentId, expected.fingerprint))
  return { fresh, freshScope, current, exposed }
}

/** A retained tool may return only under its same original parent, placement and current grant. */
export const recheckPreparedMcpTool = async (
  prisma: PrismaClient,
  scope: Parameters<typeof loadFreshRegistryRow>[1],
  expected: Parameters<typeof loadFreshRegistryRow>[2] & {
    instanceId: string; deepWater: boolean; sourceScope: { scopeType: string; scopeId: string } | null
  },
  use: OriginalMcpCredentialUse | null,
): Promise<void> => {
  await assertExecutionMcpCredential(scope.execution, use)
  const { fresh, exposed } = await loadFreshRegistryRow(prisma, scope, expected)
  await assertExecutionMcpCredential(scope.execution, use)
  const instance = fresh?.mcpInstance
  if (!exposed || !fresh || !instance || fresh.mcpInstanceId !== expected.instanceId
    || isManagedDeepWaterRow(fresh) !== expected.deepWater
    || (expected.sourceScope && (instance.scopeType !== expected.sourceScope.scopeType
      || instance.scopeId !== expected.sourceScope.scopeId))) {
    throw new FatalToolExecutionError('ORIGINAL_MCP_TOOL_ADMISSION_RETIRED')
  }
}
