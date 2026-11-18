import { useQuery, useQueryClient } from '@tanstack/react-query'
import { useMutation } from '../../providers/useContentMutation'
import { createAgentSpecialistsApi } from '@nessie/client-core'
import type { SubAgentTemplateKey } from '@nessie/schemas'
import { useApiClient } from '../../providers/ApiClientProvider'
import { agentKeys } from '../agents/keys'
import { specialistTeamKeys } from './keys'

export const useSpecialistTeam = (agentId: string, options?: { revision?: string; rootRunId?: string },
  enabled = true) => {
  const api = createAgentSpecialistsApi(useApiClient())
  return useQuery({
    enabled,
    queryKey: specialistTeamKeys.graph(agentId, options?.revision, options?.rootRunId),
    queryFn: () => api.graph(agentId, options),
    // Snapshots still revalidate access on focus and mounting. Never persist a
    // label-filled graph to the offline read cache or retain a prior root's data.
    // Live job changes invalidate this query through the authenticated activity socket.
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

/** The ready-made sub-agents this agent can be given, and which it already has. */
export const useSubAgentTemplates = (agentId: string, enabled: boolean) => {
  const api = createAgentSpecialistsApi(useApiClient())
  return useQuery({
    enabled,
    queryKey: specialistTeamKeys.templates(agentId),
    queryFn: () => api.templates(agentId),
  })
}

/** Makes a ready-made sub-agent and connects it; the new agent joins the agent lists too. */
export const useAddSubAgentTemplate = () => {
  const api = createAgentSpecialistsApi(useApiClient())
  const cache = useQueryClient()
  return useMutation({
    mutationFn: (input: { coordinatorAgentId: string; key: SubAgentTemplateKey }) =>
      api.addTemplate(input.coordinatorAgentId, input.key),
    onSuccess: () => Promise.all([
      cache.invalidateQueries({ queryKey: specialistTeamKeys.all }),
      cache.invalidateQueries({ queryKey: agentKeys.all }),
    ]),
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
