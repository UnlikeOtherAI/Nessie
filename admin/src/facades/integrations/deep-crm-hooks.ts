import { useCallback, useMemo } from 'react'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import { useMutation } from '../../providers/useContentMutation'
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
import { useApiClient } from '../../providers/ApiClientProvider'
import { useAuthSession } from '../../providers/AuthSessionProvider'
import { approvalKeys } from '../approvals/keys'
import { useTeams } from '../projects/hooks'
import { useIntegratedProducts } from './hooks'
import { integratedProductsKeyPrefix, mcpKeys } from './keys'

/**
 * The admin's reads and writes about DeepCRM as a source of agent tools
 * (docs/plans/2026-09-28-deepcrm-agent-tools): which of a team's DeepCRM tools
 * an agent holds, where the team's DeepCRM stands, reading its tool list again,
 * and answering a DeepCRM approval.
 *
 * Every verdict here is the server's. The picker draws `enabled` as sent — the
 * worker's own answer for the agent — and every DeepCRM surface reads the
 * products list's `crm` block rather than re-deriving it from enablement rows.
 */

export { DEEP_CRM_PRODUCT_SLUG }

export const DEEP_CRM_AGENT_TOOLS_PATH = '/api/integrations/products/deep-crm/agent-tools'
export const DEEP_CRM_TOOL_GROUPS_PATH = '/api/integrations/products/deep-crm/tool-groups'
export const DEEP_CRM_SYNC_PATH = '/api/integrations/products/deep-crm/sync'
export const DEEP_CRM_APP_PATH = '/admin/apps/deep-crm'
/** Where a team's CRM is chosen — the one switch that turns DeepCRM on for its agents. */
export const CRM_SETTINGS_PATH = '/comms/crm-settings'
/** The Access tab anchor that opens the agent's DeepCRM section (`ToolPicker`). */
export const DEEP_CRM_TOOLS_ANCHOR = 'agent-tool-deep-crm'

export const agentDeepCrmToolsPath = (agentId: string): string =>
  `/admin/agents/${encodeURIComponent(agentId)}?tab=access#${DEEP_CRM_TOOLS_ANCHOR}`

/**
 * The agent-tools read's cache identity: the viewer's entitlement decides what
 * comes back (which teams, `viewerCanGrant`), so the viewer is part of it. The
 * prefix lets a grant or a sync reach every agent's copy at once.
 */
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

/** Which DeepCRM tools this agent holds, per team the viewer can see — member-safe. */
export const useDeepCrmAgentTools = (agentId: string | null, enabled = true) => {
  const apiClient = useApiClient()
  const { me } = useAuthSession()
  const viewer = me
    ? { organizationId: me.context.organizationId, teamId: me.context.teamId, userId: me.user.id }
    : null

  return useQuery<DeepCrmAgentToolsResponse>({
    enabled: enabled && viewer !== null && agentId !== null,
    queryFn: () => apiClient.get(
      `${DEEP_CRM_AGENT_TOOLS_PATH}?agentId=${encodeURIComponent(agentId ?? '')}`,
      DeepCrmAgentToolsResponseSchema,
    ),
    queryKey: viewer && agentId
      ? deepCrmAgentToolsKey(viewer, agentId)
      : [...deepCrmAgentToolsKeyPrefix, 'none'],
  })
}

/** The About tab's read: the session team's DeepCRM tools by group, no agent. */
export const deepCrmToolGroupsKeyPrefix =
  ['integrations', 'products', 'deep-crm', 'tool-groups'] as const

export const deepCrmToolGroupsKey = (viewer: { organizationId: string; teamId: string; userId: string }) => [
  ...deepCrmToolGroupsKeyPrefix,
  viewer.organizationId,
  viewer.teamId,
  viewer.userId,
] as const

/** What the session team's DeepCRM offers agents, group by group (the About tab). */
export const useDeepCrmToolGroups = (enabled = true) => {
  const apiClient = useApiClient()
  const { me } = useAuthSession()
  const viewer = me
    ? { organizationId: me.context.organizationId, teamId: me.context.teamId, userId: me.user.id }
    : null
  return useQuery<DeepCrmToolGroupsResponse>({
    enabled: enabled && viewer !== null,
    queryFn: () => apiClient.get(DEEP_CRM_TOOL_GROUPS_PATH, DeepCrmToolGroupsResponseSchema),
    queryKey: viewer ? deepCrmToolGroupsKey(viewer) : [...deepCrmToolGroupsKeyPrefix, 'none'],
  })
}

/**
 * Every read a change to a team's DeepCRM makes stale: the products list's
 * `crm` verdict, each agent's DeepCRM tools, the About tab's groups and the
 * tool registry. A Refresh, a Sync as me and the realtime
 * `integration.product.updated` frame all read these again.
 */
export const DEEP_CRM_DEPENDENT_KEY_PREFIXES = [
  integratedProductsKeyPrefix,
  deepCrmAgentToolsKeyPrefix,
  deepCrmToolGroupsKeyPrefix,
  mcpKeys.tools,
] as const

/**
 * Read every agent's DeepCRM verdicts again, resolving once the mounted ones
 * are back — a standard row moved by the generic agent PUT changes them too.
 */
export const useRefreshDeepCrmAgentTools = () => {
  const queryClient = useQueryClient()
  return useCallback(
    () => queryClient.invalidateQueries({ queryKey: deepCrmAgentToolsKeyPrefix }),
    [queryClient],
  )
}

export type DeepCrmReadinessRead = {
  /** The `deep-crm` products entry; null while loading, or when this Nessie lists no DeepCRM. */
  product: IntegratedProductResponse | null
  /**
   * The team's DeepCRM verdict for this viewer. Null while it loads, when the
   * products entry is absent, or outside a team context (the server sends no
   * block there) — never guessed from the enablement fields.
   */
  readiness: DeepCrmReadiness | null
  /** The products list could not be read, or its `crm` block broke the contract. */
  isError: boolean
  isLoading: boolean
}

/**
 * The verdict as read from one state of the products query. Pure, so every
 * case is tested without a query. A block that does not match the contract (an
 * admin and an API deployed at different versions) is an error, not a state.
 */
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

/** The team's DeepCRM verdict (`readDeepCrmReadiness`), with a way to read it again. */
export const useDeepCrmReadiness = () => {
  const products = useIntegratedProducts()
  const { data, isError, isPending, refetch } = products
  const read = useMemo(
    () => readDeepCrmReadiness({ data, isError, isPending }),
    [data, isError, isPending],
  )
  return useMemo(() => ({ ...read, retry: () => void refetch() }), [read, refetch])
}

/**
 * The name of the team this session acts in — the team every `crm` verdict,
 * Refresh and Sync as me are about. Null until the team list is read.
 */
export const useSessionTeamName = (): string | null => {
  const { me } = useAuthSession()
  const teams = useTeams()
  const teamId = me?.context.teamId
  return teams.data?.find((team) => team.id === teamId)?.name ?? null
}

/**
 * Refresh tools, or Sync as me (`adoptIdentity: true`): read DeepCRM's tool
 * list again as the presser. Sync as me also makes the presser the identity the
 * six-hourly sweep signs as. The answer is the fresh products entry, so every
 * DeepCRM read — the products list, each agent's picker, the registry — is
 * read again, refused or not (a refusal can itself have moved the health).
 */
export const useSyncDeepCrm = () => {
  const apiClient = useApiClient()
  const queryClient = useQueryClient()
  return useMutation({
    mutationFn: (input: { adoptIdentity: boolean }) =>
      apiClient.post<IntegratedProductResponse>(DEEP_CRM_SYNC_PATH, input),
    onSettled: () => {
      for (const queryKey of DEEP_CRM_DEPENDENT_KEY_PREFIXES) void queryClient.invalidateQueries({ queryKey })
    },
  })
}

/**
 * Answer a DeepCRM approval card. The shared resolve route takes an optional
 * note (`ResolveApprovalBodySchema`) and DeepCRM records it with the decision,
 * so this card sends it; the generic card has no note to send.
 */
export const useResolveDeepCrmApproval = () => {
  const apiClient = useApiClient()
  const queryClient = useQueryClient()
  return useMutation({
    mutationFn: (input: { id: string; note: string; resolution: 'approved' | 'rejected' }) =>
      apiClient.post(`/api/approvals/${input.id}/resolve`, {
        resolution: input.resolution,
        ...(input.note.trim() ? { note: input.note.trim() } : {}),
      }),
    onSettled: () => {
      void queryClient.invalidateQueries({ queryKey: approvalKeys.all })
    },
  })
}
