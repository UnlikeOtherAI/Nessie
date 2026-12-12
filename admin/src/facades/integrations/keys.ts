// Integration cache keys. The rules every keys.ts answers to — a family root
// that prefixes its members, and no key spelled as a literal at a call site —
// are documented in src/lib/query-keys.ts and enforced by
// test/query-key-invariants.test.ts.

export const mcpKeys = {
  tools: ['mcp-tools'] as const,
}

/**
 * Integration reads are entitlement-switched surfaces: the caller's org, team,
 * user, and owner verdict decide what comes back, so all four are part of cache
 * identity. Each family keeps a bare prefix beside its scoped key so a mutation
 * can invalidate every scope at once.
 */
export type IntegrationQueryScope = {
  isOrganizationAdmin: boolean
  organizationId: string
  teamId: string
  userId: string
}

const scopeParts = (scope: IntegrationQueryScope) => [
  scope.organizationId,
  scope.teamId,
  scope.userId,
  scope.isOrganizationAdmin ? 'admin' : 'member',
] as const

export const integrationManifestKey = (productSlug?: string) =>
  ['integrations', 'manifest', productSlug ?? 'none'] as const

export const integratedProductsKeyPrefix =
  ['integrations', 'products', 'catalog'] as const

export const integratedProductsKey = (scope: IntegrationQueryScope) => [
  ...integratedProductsKeyPrefix,
  ...scopeParts(scope),
] as const

export const deepWaterAgentAccessKeyPrefix =
  ['integrations', 'products', 'deep-water', 'agent-access'] as const

export const deepWaterAgentAccessKey = (scope: IntegrationQueryScope) => [
  ...deepWaterAgentAccessKeyPrefix,
  ...scopeParts(scope),
] as const

export const mcpToolRegistryKey = (
  scope: IntegrationQueryScope,
  enabled: boolean,
  filters: {
    scopeKey?: string
    source?: string
    status?: string
  },
) => [
  ...mcpKeys.tools,
  ...scopeParts(scope),
  enabled ? 'enabled' : 'disabled',
  filters.status ?? null,
  filters.source ?? null,
  filters.scopeKey ?? null,
] as const

export const toolPolicyTargetsKeyPrefix =
  [...mcpKeys.tools, 'policy-targets'] as const

export const toolPolicyTargetsKey = (scope: {
  isOrganizationAdmin: boolean
  organizationId: string
  userId: string
}) => [
  ...toolPolicyTargetsKeyPrefix,
  scope.organizationId,
  scope.userId,
  scope.isOrganizationAdmin ? 'admin' : 'member',
] as const

export const DEEP_CRM_APP_PATH = '/admin/apps/deep-crm'

export const deepCrmAgentToolsKeyPrefix =
  ['integrations', 'products', 'deep-crm', 'agent-tools'] as const

export const deepCrmAgentToolsKey = (
  viewer: { organizationId: string; teamId: string; userId: string },
  agentId: string,
) => [
  ...deepCrmAgentToolsKeyPrefix,
  viewer.organizationId,
  viewer.teamId,
  viewer.userId,
  agentId,
] as const

export const deepCrmToolGroupsKeyPrefix =
  ['integrations', 'products', 'deep-crm', 'tool-groups'] as const

export const deepCrmToolGroupsKey = (viewer: { organizationId: string; teamId: string; userId: string }) => [
  ...deepCrmToolGroupsKeyPrefix,
  viewer.organizationId,
  viewer.teamId,
  viewer.userId,
] as const

export const DEEP_CRM_DEPENDENT_KEY_PREFIXES = [
  integratedProductsKeyPrefix,
  deepCrmAgentToolsKeyPrefix,
  deepCrmToolGroupsKeyPrefix,
  mcpKeys.tools,
] as const
