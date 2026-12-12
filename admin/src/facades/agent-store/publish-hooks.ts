import type {
  AgentStoreDraftBody,
  AgentStoreDraftResult,
  AgentStoreInventory,
  AgentStoreItemPatch,
  AgentStoreMineResponse,
  AgentStorePublication,
  AgentStorePublishableAgentsResponse,
  AgentStorePublishResult,
  AgentStoreVersionDetail,
  AgentStoreVersionItemDetail,
  AgentStoreVersionPatch,
} from '@nessie/schemas'
import { useApiMutation, useApiQuery } from '../shared/api-hooks'
import { agentStoreKeys } from './keys'

const agentPath = (agentId: string | undefined): string => `/api/v1/agents/${encodeURIComponent(agentId ?? '')}`
const versionPath = (versionId: string | undefined): string =>
  `/api/v1/agents/agent-store/versions/${encodeURIComponent(versionId ?? '')}`

export const useAgentStorePublication = (agentId: string | undefined, enabled = true) =>
  useApiQuery<AgentStorePublication>({
    enabled: enabled && Boolean(agentId),
    keepPrevious: true,
    path: `${agentPath(agentId)}/store`,
    queryKey: agentStoreKeys.publication(agentId),
  })

export const useAgentStoreInventory = (agentId: string | undefined, enabled: boolean) =>
  useApiQuery<AgentStoreInventory>({
    enabled: enabled && Boolean(agentId),
    keepPrevious: true,
    path: `${agentPath(agentId)}/store/inventory`,
    queryKey: agentStoreKeys.inventory(agentId),
  })

export const usePublishableAgents = (enabled: boolean) =>
  useApiQuery<AgentStorePublishableAgentsResponse>({
    enabled,
    path: '/api/v1/agents/agent-store/publishable-agents',
    queryKey: agentStoreKeys.publishableAgents,
  })

export const useMyAgentListings = (enabled: boolean) =>
  useApiQuery<AgentStoreMineResponse>({
    enabled,
    path: '/api/v1/agents/agent-store/mine',
    queryKey: agentStoreKeys.mine,
  })

/** How often step 2 re-reads a version while anything in it is being prepared or checked. */
export const AGENT_STORE_PREPARING_POLL_MS = 2_000

export const isAgentStoreVersionBusy = (version: AgentStoreVersionDetail | undefined): boolean =>
  version !== undefined
  && (version.status === 'preparing'
    || version.items.some((item) => item.state === 'pending' || item.state === 'checking'))

export const useAgentStoreVersion = (versionId: string | undefined) =>
  useApiQuery<AgentStoreVersionDetail>({
    enabled: Boolean(versionId),
    keepPrevious: true,
    path: versionPath(versionId),
    queryKey: agentStoreKeys.version(versionId),
    refetchInterval: (query) =>
      isAgentStoreVersionBusy(query.state.data) ? AGENT_STORE_PREPARING_POLL_MS : false,
  })

export const useAgentStoreVersionItem = (
  versionId: string | undefined,
  itemId: string | undefined,
  revision: string,
) =>
  useApiQuery<AgentStoreVersionItemDetail>({
    enabled: Boolean(versionId) && Boolean(itemId),
    keepPrevious: true,
    path: `${versionPath(versionId)}/items/${encodeURIComponent(itemId ?? '')}`,
    queryKey: agentStoreKeys.versionItem(versionId, itemId, revision),
  })

export const useCreateAgentStoreDraft = (agentId: string) =>
  useApiMutation({
    waitForInvalidation: true,
    invalidate: [agentStoreKeys.all],
    mutationFn: (api, body: AgentStoreDraftBody) =>
      api.post<AgentStoreDraftResult>(`${agentPath(agentId)}/store/versions`, body),
  })

/** Every write to an open version: one hook, so each refreshes the same reads. */
export const useAgentStoreVersionActions = (versionId: string) => {
  const versionKey = [agentStoreKeys.version(versionId)] as const
  const storeKey = [agentStoreKeys.all] as const
  const itemKeys = (_r: unknown, input: { itemId: string }) => [
    agentStoreKeys.version(versionId),
    agentStoreKeys.versionItem(versionId, input.itemId).slice(0, 4),
  ]

  const patchVersion = useApiMutation({
    waitForInvalidation: true,
    invalidate: versionKey,
    mutationFn: (api, body: AgentStoreVersionPatch) => api.patch(versionPath(versionId), body),
  })
  const patchItem = useApiMutation<unknown, { itemId: string; patch: AgentStoreItemPatch }>({
    waitForInvalidation: true,
    mutationFn: (api, input) =>
      api.patch(`${versionPath(versionId)}/items/${encodeURIComponent(input.itemId)}`, input.patch),
    invalidate: itemKeys,
  })
  const decideFinding = useApiMutation<unknown, { findingId: string; itemId: string; keep: boolean }>({
    waitForInvalidation: true,
    mutationFn: (api, input) =>
      api.put(
        `${versionPath(versionId)}/findings/${encodeURIComponent(input.findingId)}/decision`,
        { keep: input.keep },
      ),
    invalidate: itemKeys,
  })
  const prepareAgain = useApiMutation({
    waitForInvalidation: true,
    invalidate: versionKey,
    mutationFn: (api) => api.post(`${versionPath(versionId)}/prepare`, {}),
  })
  const publish = useApiMutation({
    waitForInvalidation: true,
    invalidate: storeKey,
    mutationFn: (api) => api.post<AgentStorePublishResult>(`${versionPath(versionId)}/publish`, {}),
  })
  const takeBack = useApiMutation({
    waitForInvalidation: true,
    invalidate: storeKey,
    mutationFn: (api) => api.post(`${versionPath(versionId)}/take-back`, {}),
  })
  const discard = useApiMutation({
    waitForInvalidation: true,
    invalidate: storeKey,
    mutationFn: (api) => api.delete(versionPath(versionId)),
  })

  return { decideFinding, discard, patchItem, patchVersion, prepareAgain, publish, takeBack }
}

export const useWithdrawAgentListing = (slug: string) =>
  useApiMutation({
    waitForInvalidation: true,
    invalidate: [agentStoreKeys.all],
    mutationFn: (api) => api.post(`/api/v1/agents/agent-store/listings/${encodeURIComponent(slug)}/withdraw`, {}),
  })

export const useRemoveAgentListing = (slug: string) =>
  useApiMutation({
    waitForInvalidation: true,
    invalidate: [agentStoreKeys.all],
    mutationFn: (api, reason: string) =>
      api.post(`/api/v1/agents/agent-store/listings/${encodeURIComponent(slug)}/remove`, { reason }),
  })
