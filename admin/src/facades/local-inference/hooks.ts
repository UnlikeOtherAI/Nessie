import { agentKeys } from '../agents/keys'
import { useAdmittedQuery, useApiMutation } from '../shared/api-hooks'
import { localInferenceKeys } from './keys'

export type LocalInferenceHost = {
  role: 'local_weights' | 'chatgpt' | 'local_cli'
  displayLabel: string
  personalProfileId: string | null
  personalTeamId: string | null
  availability: 'online' | 'offline' | 'unknown'
  executorId: string | null
  id: string
  lastSeenAt: string | null
  models: Array<{ manifestDigest: string; name: string; displayName?: string; cliEngineState?: 'ready' | 'signed_out' }>
  cli?: {
    engine: 'claude-code' | 'codex'
    profileId: string | null
    withdrawnReason: 'switched_off' | 'signed_out' | 'not_installed' | null
  }
  modelChoice?: { revision: number; modelName: string; displayName: string; manifestDigest: string } | null
  paused: boolean
  sharedWithTeam?: boolean
  status: 'needs_rebinding' | 'pending' | 'revoked' | 'active' | 'unconfigured'
  transport: 'desktop' | 'executor'
  resource?: {
    resourceId: string
    capacity: number
    controlRevision: number
    paused: boolean
    healthReason: 'termination_uncertain' | null
  }
}

type HostList = { chatgptAvailable: boolean; hosts: LocalInferenceHost[] }

export const useLocalInferenceHosts = () =>
  useAdmittedQuery<HostList>({
    path: '/api/v1/inference/local/hosts',
    queryKey: (generation) => localInferenceKeys.hostsInContext(generation),
    refetchInterval: 30_000,
  })

export const useLocalInferenceHostAction = () =>
  useApiMutation<unknown, { action: 'pause' | 'resume' | 'revoke'; hostId: string }>({
    invalidate: [localInferenceKeys.all],
    mutationFn: (api, input) => api.post(`/api/v1/inference/local/hosts/${input.hostId}/${input.action}`, {}),
  })

export const useLocalInferenceCapacity = () =>
  useApiMutation<unknown, { hostId: string; capacity: number }>({
    invalidate: [localInferenceKeys.all],
    mutationFn: (api, input) => api.post(`/api/v1/inference/local/hosts/${input.hostId}/capacity`, { capacity: input.capacity }),
  })

export const useEnrollLocalInferenceDesktopHost = () =>
  useApiMutation<{ hostId: string; organizationId: string }, { displayLabel: string; publicKey: string }>({
    invalidate: [localInferenceKeys.all],
    mutationFn: (api, input) => api.post('/api/v1/inference/local/hosts/enroll', input),
  })

export const useEnterLocalModelContext = () =>
  useApiMutation<unknown, { hostId: string; modelName: string; contextTokens: number }>({
    waitForInvalidation: true,
    invalidate: [agentKeys.models, localInferenceKeys.all],
    mutationFn: (api, input) => api.put(`/api/v1/inference/local/hosts/${input.hostId}/model-context`, {
      modelName: input.modelName,
      contextTokens: input.contextTokens,
    }),
  })

export const usePrepareLocalInferenceBinding = () =>
  useApiMutation<
    { bindingId: string },
    { agentId: string; hostId: string; manifestDigest: string; modelName: string; ownPlanForTeam?: true }
  >({
    mutationFn: (api, { agentId, ...body }) => api.post(`/api/v1/inference/agents/${agentId}/local-inference/prepare`, body),
  })

export const usePersonalConnectionModel = () =>
  useApiMutation<unknown, { hostId: string; expectedRevision: number; modelName: string; manifestDigest: string }>({
    waitForInvalidation: true,
    invalidate: [localInferenceKeys.all, agentKeys.all],
    mutationFn: (api, { hostId, ...body }) => api.put(`/api/v1/inference/local/hosts/${hostId}/chatgpt-model`, body),
    // The next selection must use the new catalogue and expectedRevision.
    // Keep the picker pending until the host read settles, including after a conflict.
    onError: (_err, _vars, { queryClient }) =>
      queryClient.invalidateQueries({ queryKey: localInferenceKeys.all }),
  })
