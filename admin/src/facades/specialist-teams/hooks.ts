import { useQuery, useQueryClient } from '@tanstack/react-query'
import { useMutation } from '../../providers/useContentMutation'
import { createAgentSpecialistsApi } from '@nessie/client-core'
import { AgentSpecialistGraphSchema } from '@nessie/schemas'
import { useApiClient } from '../../providers/ApiClientProvider'
import { specialistTeamKeys } from './keys'

export const useSpecialistTeam = (agentId: string, options?: { revision?: string; rootRunId?: string },
  enabled = true) => {
  const client = useApiClient(), api = createAgentSpecialistsApi(client), cache = useQueryClient()
  const key = specialistTeamKeys.graph(agentId, options?.revision, options?.rootRunId)
  return useQuery({
    enabled,
    staleTime: Infinity,
    queryKey: key,
    queryFn: () => options?.revision || options?.rootRunId || cache.getQueryState(key)?.dataUpdatedAt
      ? api.graph(agentId, options)
      : client.get(`/api/agents/${agentId}/page/sub-agents`, AgentSpecialistGraphSchema),
    // Revisit the same team snapshot without another read. Mutations and the
    // authenticated activity socket invalidate it; keep label-filled graphs
    // out of the offline read cache and isolate each root in its own key.
    refetchInterval: false,
  })
}

export const useSpecialistCandidates = (agentId: string, enabled: boolean) => {
  const api = createAgentSpecialistsApi(useApiClient())
  return useQuery({
    enabled,
    queryKey: specialistTeamKeys.candidates(agentId),
    queryFn: () => api.candidates(agentId),
  })
}

export const useSaveSpecialist = () => {
  const api = createAgentSpecialistsApi(useApiClient())
  const cache = useQueryClient()
  return useMutation({
    mutationFn: ({ coordinatorAgentId, specialistAgentId, ...body }: {
      coordinatorAgentId: string; specialistAgentId: string; purpose: string; enabled: boolean
    }) => api.upsert(coordinatorAgentId, specialistAgentId, body),
    onSuccess: () => cache.invalidateQueries({ queryKey: specialistTeamKeys.all }),
  })
}

export const useRemoveSpecialist = () => {
  const api = createAgentSpecialistsApi(useApiClient())
  const cache = useQueryClient()
  return useMutation({
    mutationFn: (input: { coordinatorAgentId: string; specialistAgentId: string }) =>
      api.remove(input.coordinatorAgentId, input.specialistAgentId),
    onSuccess: () => cache.invalidateQueries({ queryKey: specialistTeamKeys.all }),
  })
}
