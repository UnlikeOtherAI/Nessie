import { publicInstanceTransport, type McpInstanceRow } from '@nessie/mcp-manage'

/** Explicit response fields prevent new private columns from becoming API fields. */
export const publicInstance = (instance: McpInstanceRow) => ({
  id: instance.id,
  catalogEntryId: instance.catalogEntryId,
  organizationId: instance.organizationId,
  scopeType: instance.scopeType,
  scopeId: instance.scopeId,
  transportConfig: publicInstanceTransport(instance.transportConfig),
  discoveredTools: instance.discoveredTools,
  catalogueRevision: instance.catalogueRevision,
  requiresExplicitToolGrant: instance.requiresExplicitToolGrant,
  lifecycleState: instance.lifecycleState,
  healthLastCheckedAt: instance.healthLastCheckedAt,
  healthFailureCount: instance.healthFailureCount,
  lastError: instance.lastError,
  installedBy: instance.installedBy,
  createdAt: instance.createdAt,
  updatedAt: instance.updatedAt,
})
