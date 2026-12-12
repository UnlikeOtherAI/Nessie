import { useCallback, useMemo } from 'react'
import { useQueryClient } from '@tanstack/react-query'
import {
  DEEP_CRM_PRODUCT_SLUG,
  DeepCrmAgentToolsResponseSchema,
  DeepCrmReadinessSchema,
  DeepCrmToolGroupsResponseSchema,
  type DeepCrmAgentToolsResponse,
  type DeepCrmReadiness,
  type DeepCrmToolGroupsResponse,
  type IntegratedProductResponse,
} from '@nessie/schemas'
import { withQueryParams } from '../../lib/url'
import { useAuthSession } from '../../providers/AuthSessionProvider'
import { approvalKeys } from '../approvals/keys'
import { useSessionTeam } from '../projects/hooks'
import { useApiMutation, useApiQuery } from '../shared/api-hooks'
import { useIntegratedProducts } from './hooks'
import {
  DEEP_CRM_APP_PATH,
  DEEP_CRM_DEPENDENT_KEY_PREFIXES,
  deepCrmAgentToolsKey,
  deepCrmAgentToolsKeyPrefix,
  deepCrmToolGroupsKey,
  deepCrmToolGroupsKeyPrefix,
} from './keys'

export {
  DEEP_CRM_APP_PATH,
  DEEP_CRM_DEPENDENT_KEY_PREFIXES,
  DEEP_CRM_PRODUCT_SLUG,
  deepCrmAgentToolsKey,
  deepCrmAgentToolsKeyPrefix,
  deepCrmToolGroupsKey,
  deepCrmToolGroupsKeyPrefix,
}

export const DEEP_CRM_AGENT_TOOLS_PATH = '/api/v1/integrations/products/deep-crm/agent-tools'
export const DEEP_CRM_TOOL_GROUPS_PATH = '/api/v1/integrations/products/deep-crm/tool-groups'
export const DEEP_CRM_SYNC_PATH = '/api/v1/integrations/products/deep-crm/sync'
/** The Access tab anchor that opens the agent's DeepCRM section (`ToolPicker`). */
export const DEEP_CRM_TOOLS_ANCHOR = 'agent-tool-deep-crm'

export const agentDeepCrmToolsPath = (agentId: string): string =>
  `/admin/agents/${encodeURIComponent(agentId)}?tab=access#${DEEP_CRM_TOOLS_ANCHOR}`

const useDeepCrmViewer = () => {
  const { me } = useAuthSession()
  return me ? { organizationId: me.context.organizationId, teamId: me.context.teamId, userId: me.user.id } : null
}

/** Which DeepCRM tools this agent holds, per team the viewer can see — member-safe. */
export const useDeepCrmAgentTools = (agentId: string | null, enabled = true) => {
  const viewer = useDeepCrmViewer()
  return useApiQuery<DeepCrmAgentToolsResponse>({
    enabled: enabled && viewer !== null && agentId !== null,
    path: withQueryParams(DEEP_CRM_AGENT_TOOLS_PATH, { agentId: agentId ?? '' }),
    queryKey: viewer && agentId ? deepCrmAgentToolsKey(viewer, agentId) : [...deepCrmAgentToolsKeyPrefix, 'none'],
    schema: DeepCrmAgentToolsResponseSchema,
  })
}

/** What the session team's DeepCRM offers agents, group by group (the About tab). */
export const useDeepCrmToolGroups = (enabled = true) => {
  const viewer = useDeepCrmViewer()
  return useApiQuery<DeepCrmToolGroupsResponse>({
    enabled: enabled && viewer !== null,
    path: DEEP_CRM_TOOL_GROUPS_PATH,
    queryKey: viewer ? deepCrmToolGroupsKey(viewer) : [...deepCrmToolGroupsKeyPrefix, 'none'],
    schema: DeepCrmToolGroupsResponseSchema,
  })
}

export const useRefreshDeepCrmAgentTools = () => {
  const queryClient = useQueryClient()
  return useCallback(
    () => queryClient.invalidateQueries({ queryKey: deepCrmAgentToolsKeyPrefix }),
    [queryClient],
  )
}

export type DeepCrmReadinessRead = {
  product: IntegratedProductResponse | null
  readiness: DeepCrmReadiness | null
  isError: boolean
  isLoading: boolean
}

export const readDeepCrmReadiness = (products: {
  data: IntegratedProductResponse[] | undefined
  isError: boolean
  isPending: boolean
}): DeepCrmReadinessRead => {
  const product = products.data?.find((entry) => entry.slug === DEEP_CRM_PRODUCT_SLUG) ?? null
  const sent: unknown = product?.crm
  const parsed = sent === undefined ? null : DeepCrmReadinessSchema.safeParse(sent)
  const broken = parsed !== null && !parsed.success
  return {
    isError: (products.isError && products.data === undefined) || broken,
    isLoading: products.isPending,
    product,
    readiness: parsed?.success ? parsed.data : null,
  }
}

export const useDeepCrmReadiness = () => {
  const { data, isError, isPending, refetch } = useIntegratedProducts()
  const read = useMemo(() => readDeepCrmReadiness({ data, isError, isPending }), [data, isError, isPending])
  return useMemo(() => ({ ...read, retry: () => void refetch() }), [read, refetch])
}

export const useSessionTeamName = (): string | null => useSessionTeam()?.name ?? null

export const useSyncDeepCrm = () =>
  useApiMutation<IntegratedProductResponse, { adoptIdentity: boolean }>({
    invalidateOnSettled: DEEP_CRM_DEPENDENT_KEY_PREFIXES,
    mutationFn: (apiClient, input) => apiClient.post<IntegratedProductResponse>(DEEP_CRM_SYNC_PATH, input),
  })

export const useResolveDeepCrmApproval = () =>
  useApiMutation<unknown, { id: string; note: string; resolution: 'approved' | 'rejected' }>({
    invalidateOnSettled: [approvalKeys.all],
    mutationFn: (apiClient, input) =>
      apiClient.post(`/api/v1/workflows/approvals/${input.id}/resolve`, {
        resolution: input.resolution,
        ...(input.note.trim() ? { note: input.note.trim() } : {}),
      }),
  })
