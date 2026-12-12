import { createAgentSpecialistsApi } from '@nessie/client-core'
import { agentKeys } from '../agents/keys'
import { specialistTeamKeys } from './keys'
import { useApiMutation, useApiQuery } from '../shared/api-hooks'

export const useSpecialistTeam = (
  agentId: string,
  options?: { revision?: string; rootRunId?: string },
  enabled = true,
) =>
  useApiQuery({
    enabled,
    queryFn: (api) => createAgentSpecialistsApi(api).graph(agentId, options),
    queryKey: specialistTeamKeys.graph(agentId, options?.revision, options?.rootRunId),
    refetchInterval: false,
  })

export const useSpecialistCandidates = (agentId: string, enabled: boolean) =>
  useApiQuery({
    enabled,
    queryFn: (api) => createAgentSpecialistsApi(api).candidates(agentId),
    queryKey: specialistTeamKeys.candidates(agentId),
  })

export const useSubAgentTemplates = (agentId: string, enabled: boolean) =>
  useApiQuery({
    enabled,
    queryFn: (api) => createAgentSpecialistsApi(api).templates(agentId),
    queryKey: specialistTeamKeys.templates(agentId),
  })

export const useAddSubAgentTemplate = () =>
  useApiMutation({
    waitForInvalidation: true,
    invalidate: [specialistTeamKeys.all, agentKeys.all],
    mutationFn: (api, input: { coordinatorAgentId: string; key: string }) =>
      createAgentSpecialistsApi(api).addTemplate(input.coordinatorAgentId, input.key),
  })

export const useSaveSpecialist = () =>
  useApiMutation({
    waitForInvalidation: true,
    invalidate: [specialistTeamKeys.all],
    mutationFn: (api, { coordinatorAgentId, specialistAgentId, ...body }: {
      coordinatorAgentId: string
      specialistAgentId: string
      purpose: string
      enabled: boolean
    }) => createAgentSpecialistsApi(api).upsert(coordinatorAgentId, specialistAgentId, body),
  })

export const useRemoveSpecialist = () =>
  useApiMutation({
    waitForInvalidation: true,
    invalidate: [specialistTeamKeys.all],
    mutationFn: (api, input: { coordinatorAgentId: string; specialistAgentId: string }) =>
      createAgentSpecialistsApi(api).remove(input.coordinatorAgentId, input.specialistAgentId),
  })
