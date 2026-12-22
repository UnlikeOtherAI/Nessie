import { useTicketToolCopy } from '../tools/ticket-tool-copy'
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
import { withQueryParams } from '../../lib/url'
import { useIsOrganizationAdmin } from '../auth/hooks'
import { useAuthSession } from '../../providers/AuthSessionProvider'
import { useApiMutation, useApiQuery } from '../shared/api-hooks'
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

export const useMcpToolRegistry = (filters: ToolRegistryFilters = {}, enabled = true) => {
  const { me } = useAuthSession()
  const isOrganizationAdmin = useIsOrganizationAdmin()
  const scope = me
    ? { isOrganizationAdmin, organizationId: me.context.organizationId, teamId: me.context.teamId, userId: me.user.id }
    : null
  const select = useTicketToolCopy<McpToolRegistryRecord>()
  return useApiQuery<McpToolRegistryRecord[]>({
    select,
    enabled: enabled && scope !== null,
    path: withQueryParams('/api/v1/integrations/mcp/tools', filters),
    queryKey: scope ? mcpToolRegistryKey(scope, enabled, filters) : [...mcpKeys.tools, 'signed-out'],
  })
}

export const useAgentToolPolicyTargets = (enabled = true) => {
  const { me } = useAuthSession()
  const isOrganizationAdmin = useIsOrganizationAdmin()
  const scope = me ? { isOrganizationAdmin, organizationId: me.context.organizationId,
    teamId: me.context.teamId, userId: me.user.id } : null
  return useApiQuery<AgentToolPolicyTarget[]>({
    enabled: enabled && scope !== null,
    path: '/api/v1/integrations/mcp/tools/policy-targets',
    queryKey: scope ? toolPolicyTargetsKey(scope) : [...toolPolicyTargetsKeyPrefix, 'signed-out'],
  })
}

export const invalidateAgentToolPolicy = (queryClient: QueryClient, agentId: string): void => {
  for (const queryKey of [
    toolPolicyTargetsKeyPrefix,
    deepWaterAgentAccessKeyPrefix,
    deepCrmAgentToolsKeyPrefix,
    agentKeys.all,
    browserCloudKeys.agentBrowser(agentId),
    browserCloudKeys.sessions,
  ]) {
    void queryClient.invalidateQueries({ queryKey })
  }
}

export const useSetAgentToolPolicyEntry = () =>
  useApiMutation<AgentToolPolicyTarget, SetAgentToolPolicyEntryRequest & {
    agentId: string
    invalidate?: boolean
    toolRegistryEntryId: string
  }>({
    mutationFn: (api, input) =>
      api.patch(`/api/v1/integrations/mcp/tools/${input.toolRegistryEntryId}/policy-targets/${input.agentId}`, { enabled: input.enabled }),
    onSuccess: (_target, input, { queryClient }) => {
      if (input.invalidate !== false) invalidateAgentToolPolicy(queryClient, input.agentId)
    },
  })

export const useSetAgentToolPolicyEntries = () =>
  useApiMutation<AgentToolPolicyTarget, SetAgentToolPolicyEntriesRequest & { agentId: string; invalidate?: boolean }>({
    mutationFn: (api, input) =>
      api.patch(`/api/v1/integrations/mcp/tools/policy-targets/${input.agentId}`, { entries: input.entries }),
    onSuccess: (_target, input, { queryClient }) => {
      if (input.invalidate !== false) invalidateAgentToolPolicy(queryClient, input.agentId)
    },
  })

export const useSetToolRegistryStatus = () =>
  useApiMutation<SetToolRegistryStatusResponse, SetToolRegistryStatusRequest>({
    invalidate: [mcpKeys.tools],
    mutationFn: (api, input) => api.post('/api/v1/integrations/mcp/tools/status', input),
  })
