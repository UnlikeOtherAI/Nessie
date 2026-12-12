import { useQuery,
  useQueryClient, } from '@tanstack/react-query'
import { useMutation } from '../../providers/useContentMutation'
import type { QueryClient } from '@tanstack/react-query'
import type {
  AgentToolPolicyTarget,
  SetAgentToolPolicyEntriesRequest,
  SetAgentToolPolicyEntryRequest,
  SetToolRegistryStatusRequest,
  SetToolRegistryStatusResponse,
  ToolGrantSource,
  ToolGrantState,
  ToolRegistryEntryStatus,
  ToolRegistrySource,
  ToolRegistryTransport,
} from '@nessie/schemas'
import { useIsOrganizationAdmin } from '../auth/hooks'
import { useApiClient } from '../../providers/ApiClientProvider'
import { useAuthSession } from '../../providers/AuthSessionProvider'
import { agentKeys } from '../agents/keys'
import { browserCloudKeys } from '../browser-cloud/keys'
import { deepCrmAgentToolsKeyPrefix } from '../integrations/deep-crm-hooks'
import {
  deepWaterAgentAccessKeyPrefix,
  mcpKeys,
  mcpToolRegistryKey,
  toolPolicyTargetsKey,
  toolPolicyTargetsKeyPrefix,
} from '../integrations/keys'

/**
 * Domain facade for the tool registry surface (`/api/v1/integrations/mcp/tools`) and its grant
 * CRUD. This backs the canonical `/admin/advanced/tools` page (filters + detail +
 * per-agent grant matrix). The list response joins each tool's existing grants
 * so the matrix can render and revoke them on first paint. The legacy
 * `useTools()` facade in `facades/tools/hooks.ts` still backs the builtin-only
 * descriptor view used by the agent designer, channel composer, and workflow
 * designer.
 */

export type McpToolRegistryRecord = {
  id: string
  organizationId: string | null
  scopeKey: string
  toolId: string
  label: string
  description: string
  source: ToolRegistrySource
  transport: ToolRegistryTransport
  transportConfig: Record<string, unknown>
  bundleId: string | null
  mcpInstanceId: string | null
  inputSchema: Record<string, unknown>
  outputSchema: Record<string, unknown> | null
  tags: string[]
  status: ToolRegistryEntryStatus
  version: string
  createdBy: string
  enabled: boolean
  builtin: boolean
  managedProductSlug: string | null
  policyKey: string
  requiresExplicitGrant: boolean
  /** A builtin the Personal Assistant always holds: its row is on and not switchable. */
  heldByPersonalAssistant?: boolean
  createdAt: string
  updatedAt: string
  grants: ToolGrantRecord[]
}

export type ToolGrantRecord = {
  id: string
  toolId: string
  state: ToolGrantState
  config: Record<string, unknown>
  source: ToolGrantSource
  roleId: string | null
  agentId: string | null
  createdAt: string
  updatedAt: string
}

export type ToolRegistryFilters = {
  status?: ToolRegistryEntryStatus
  source?: ToolRegistrySource
  scopeKey?: string
}

const buildSearch = (filters: ToolRegistryFilters): string => {
  const params = new URLSearchParams()
  if (filters.status) params.set('status', filters.status)
  if (filters.source) params.set('source', filters.source)
  if (filters.scopeKey) params.set('scopeKey', filters.scopeKey)
  const serialised = params.toString()
  return serialised ? `?${serialised}` : ''
}

export const useMcpToolRegistry = (
  filters: ToolRegistryFilters = {},
  enabled = true,
) => {
  const apiClient = useApiClient()
  const { me } = useAuthSession()
  const isOrganizationAdmin = useIsOrganizationAdmin()
  const search = buildSearch(filters)
  const scope = me
    ? {
        isOrganizationAdmin,
        organizationId: me.context.organizationId,
        teamId: me.context.teamId,
        userId: me.user.id,
      }
    : null

  return useQuery<McpToolRegistryRecord[]>({
    queryKey: scope
      ? mcpToolRegistryKey(scope, enabled, filters)
      : [...mcpKeys.tools, 'signed-out'],
    queryFn: () => apiClient.get(`/api/v1/integrations/mcp/tools${search}`),
    enabled: enabled && scope !== null,
  })
}

export const useAgentToolPolicyTargets = (enabled = true) => {
  const apiClient = useApiClient()
  const { me } = useAuthSession()
  const isOrganizationAdmin = useIsOrganizationAdmin()
  const scope = me
    ? {
        isOrganizationAdmin,
        organizationId: me.context.organizationId,
        userId: me.user.id,
      }
    : null

  return useQuery<AgentToolPolicyTarget[]>({
    queryKey: scope
      ? toolPolicyTargetsKey(scope)
      : [...toolPolicyTargetsKeyPrefix, 'signed-out'],
    queryFn: () => apiClient.get('/api/v1/integrations/mcp/tools/policy-targets'),
    enabled: enabled && scope !== null,
  })
}

export const invalidateAgentToolPolicy = (queryClient: QueryClient, agentId: string): void => {
  void queryClient.invalidateQueries({ queryKey: toolPolicyTargetsKeyPrefix })
  void queryClient.invalidateQueries({ queryKey: deepWaterAgentAccessKeyPrefix })
  void queryClient.invalidateQueries({ queryKey: deepCrmAgentToolsKeyPrefix })
  void queryClient.invalidateQueries({ queryKey: agentKeys.all })
  void queryClient.invalidateQueries({ queryKey: browserCloudKeys.agentBrowser(agentId) })
  void queryClient.invalidateQueries({ queryKey: browserCloudKeys.sessions })
}

export const useSetAgentToolPolicyEntry = () => {
  const apiClient = useApiClient()
  const queryClient = useQueryClient()

  return useMutation({
    mutationFn: (
      input: SetAgentToolPolicyEntryRequest & {
        agentId: string
        invalidate?: boolean
        toolRegistryEntryId: string
      },
    ) => apiClient.patch<AgentToolPolicyTarget>(
      `/api/v1/integrations/mcp/tools/${input.toolRegistryEntryId}/policy-targets/${input.agentId}`,
      { enabled: input.enabled },
    ),
    onSuccess: (_target, input) => {
      if (input.invalidate === false) return
      invalidateAgentToolPolicy(queryClient, input.agentId)
    },
  })
}

/**
 * Several explicit-grant rows for one agent, all or nothing — a DeepCRM group
 * switch (`PATCH /api/v1/integrations/mcp/tools/policy-targets/:agentId`). Each entry is the
 * single-row write's verdict; the server takes the product lock and the agent
 * lock once, so a group never lands half granted.
 */
export const useSetAgentToolPolicyEntries = () => {
  const apiClient = useApiClient()
  const queryClient = useQueryClient()

  return useMutation({
    mutationFn: (
      input: SetAgentToolPolicyEntriesRequest & { agentId: string; invalidate?: boolean },
    ) => apiClient.patch<AgentToolPolicyTarget>(
      `/api/v1/integrations/mcp/tools/policy-targets/${input.agentId}`,
      { entries: input.entries },
    ),
    onSuccess: (_target, input) => {
      if (input.invalidate === false) return
      invalidateAgentToolPolicy(queryClient, input.agentId)
    },
  })
}

/**
 * Owner review verdict on discovered MCP tools.
 *
 * Bulk by design — a connector routinely projects dozens of tools — but the
 * caller always names the exact ids, so what the reviewer had on screen is
 * exactly what changes.
 */
export const useSetToolRegistryStatus = () => {
  const apiClient = useApiClient()
  const queryClient = useQueryClient()

  return useMutation({
    mutationFn: (input: SetToolRegistryStatusRequest) =>
      apiClient.post<SetToolRegistryStatusResponse>(
        '/api/v1/integrations/mcp/tools/status',
        input,
      ),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: mcpKeys.tools })
    },
  })
}
