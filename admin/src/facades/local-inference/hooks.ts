import { useQuery, useQueryClient } from '@tanstack/react-query'
import { useMutation } from '../../providers/useContentMutation'
import { useApiClient } from '../../providers/ApiClientProvider'
import { localInferenceKeys } from './keys'
import { agentKeys } from '../agents/keys'
import { useTeamContentContext } from '../../providers/useTeamContentContext'
import { runInAdmittedTeamContent } from '../../lib/team-content-context'

export type LocalInferenceHost = {
  /** `local_cli`: Claude Code or Codex signed in on the computer (executor docs/local-cli-engines.md). */
  role: 'local_weights' | 'chatgpt' | 'local_cli'
  displayLabel: string
  personalProfileId: string | null
  personalTeamId: string | null
  availability: 'online' | 'offline' | 'unknown'
  executorId: string | null
  id: string
  lastSeenAt: string | null
  models: Array<{ manifestDigest: string; name: string; displayName?: string; cliEngineState?: 'ready' | 'signed_out' }>
  /** A `local_cli` host's engine, account and, while its computer does not offer it, why. */
  cli?: {
    engine: 'claude-code' | 'codex'
    profileId: string | null
    withdrawnReason: 'switched_off' | 'signed_out' | 'not_installed' | null
  }
  modelChoice?: { revision: number; modelName: string; displayName: string; manifestDigest: string } | null
  paused: boolean
  /** A local-weights or CLI computer shared for use with everyone in the selected team. */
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

type HostList = { chatgptAvailable: boolean; hosts: LocalInferenceHost[]; meta: { total: number } }

export const useLocalInferenceHosts = (enabled = true) => {
  const apiClient = useApiClient()
  const content = useTeamContentContext()
  const query = useQuery<HostList>({
    enabled: content.key !== null && enabled,
    queryKey: localInferenceKeys.hostsInContext(content.generation),
    queryFn: () => runInAdmittedTeamContent(content, () => apiClient.get<HostList>('/api/local-inference/hosts')),
    refetchInterval: enabled ? 30_000 : false,
  })
  return { ...query, data: content.key === null ? undefined : query.data }
}

export const useLocalInferenceHostAction = () => {
  const apiClient = useApiClient()
  const queryClient = useQueryClient()
  return useMutation({
    mutationFn: (input: { action: 'pause' | 'resume' | 'revoke'; hostId: string }) =>
      apiClient.post(`/api/local-inference/hosts/${input.hostId}/${input.action}`, {}),
    onSuccess: () => void queryClient.invalidateQueries({ queryKey: localInferenceKeys.all }),
  })
}

export const useLocalInferenceCapacity = () => {
  const api = useApiClient()
  const cache = useQueryClient()
  return useMutation({
    mutationFn: (input: { hostId: string; capacity: number }) =>
      api.post(`/api/local-inference/hosts/${input.hostId}/capacity`, { capacity: input.capacity }),
    onSuccess: () => void cache.invalidateQueries({ queryKey: localInferenceKeys.all }),
  })
}

/** Registers a native-protected Desktop key. Model discovery still happens only
 * in the direct host daemon after the person has deliberately prepared it. */
export const useEnrollLocalInferenceDesktopHost = () => {
  const apiClient = useApiClient()
  const queryClient = useQueryClient()
  return useMutation({
    mutationFn: (input: { displayLabel: string; publicKey: string }) =>
      apiClient.post<{ hostId: string; organizationId: string }>('/api/local-inference/hosts/enroll', input),
    onSuccess: () => void queryClient.invalidateQueries({ queryKey: localInferenceKeys.all }),
  })
}

/** The computer's owner enters a model's context window when its provider reports none.
 * Every agent's model list refetches, so the model can be chosen with it at once. */
export const useEnterLocalModelContext = () => {
  const apiClient = useApiClient()
  const queryClient = useQueryClient()
  return useMutation({
    mutationFn: (input: { hostId: string; modelName: string; contextTokens: number }) =>
      apiClient.put(`/api/local-inference/hosts/${input.hostId}/model-context`,
        { modelName: input.modelName, contextTokens: input.contextTokens }),
    onSuccess: () => Promise.all([
      queryClient.invalidateQueries({ queryKey: agentKeys.models }),
      queryClient.invalidateQueries({ queryKey: localInferenceKeys.all }),
    ]),
  })
}

/** Prepares the exact binding Save activates. The computer's owner prepares
 * it for their own agent at Save; nothing is asked of the computer itself. */
export const usePrepareLocalInferenceBinding = () => {
  const apiClient = useApiClient()
  return useMutation({
    mutationFn: (input: { agentId: string; hostId: string; manifestDigest: string; modelName: string }) => {
      const { agentId, ...body } = input
      return apiClient.post<{ bindingId: string }>(`/api/agents/${agentId}/local-inference/prepare`, body)
    },
  })
}

/** The connection owns this choice; the computer keeps the OAuth grant and provider calls. */
export const usePersonalConnectionModel = () => {
  const api = useApiClient()
  const cache = useQueryClient()
  return useMutation({
    mutationFn: (input: { hostId: string; expectedRevision: number; modelName: string; manifestDigest: string }) => {
      const { hostId, ...body } = input
      return api.put('/api/local-inference/hosts/' + hostId + '/chatgpt-model', body)
    },
    onSuccess: () => Promise.all([
      cache.invalidateQueries({ queryKey: localInferenceKeys.all }),
      cache.invalidateQueries({ queryKey: agentKeys.all }),
    ]),
    onError: () => void cache.invalidateQueries({ queryKey: localInferenceKeys.all }),
  })
}
