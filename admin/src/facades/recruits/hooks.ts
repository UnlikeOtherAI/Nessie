import type {
  NessieRecruitAccess,
  NessieRecruitHired,
  NessieRecruitSetup,
  NessieRecruitsResponse,
} from '@nessie/schemas'
import { agentMailboxKeys } from '../agent-mailbox/keys'
import { agentKeys } from '../agents/keys'
import { recruitKeys } from './keys'
import { useApiMutation, useApiQuery } from '../shared/api-hooks'

export const useNessieRecruits = () =>
  useApiQuery<NessieRecruitsResponse>({
    path: '/api/v1/agents/recruits',
    queryKey: recruitKeys.list,
  })

export const useHireNessieRecruit = () =>
  useApiMutation<NessieRecruitHired, { key: string; access?: readonly NessieRecruitAccess[] }>({
    waitForInvalidation: true,
    invalidate: [recruitKeys.all, agentKeys.all],
    mutationFn: (api, input) =>
      api.post(
        `/api/v1/agents/recruits/${encodeURIComponent(input.key)}/hire`,
        input.access?.length ? { access: input.access } : {},
      ),
  })

export const useNessieRecruitSetup = (agentId: string | undefined) =>
  useApiQuery<NessieRecruitSetup>({
    enabled: Boolean(agentId),
    path: `/api/v1/agents/recruits/agents/${encodeURIComponent(agentId ?? '')}/setup`,
    queryKey: recruitKeys.setup(agentId),
  })

export const useSetNessieRecruitAccess = (agentId: string) =>
  useApiMutation<NessieRecruitSetup, { access: NessieRecruitAccess; enabled: boolean }>({
    mutationFn: (api, input) =>
      api.put(
        `/api/v1/agents/recruits/agents/${encodeURIComponent(agentId)}/access/${encodeURIComponent(input.access)}`,
        { enabled: input.enabled },
      ),
    onSuccess: async (setup, _vars, { queryClient }) => {
      queryClient.setQueryData(recruitKeys.setup(agentId), setup)
      await Promise.all([
        queryClient.invalidateQueries({ queryKey: agentKeys.all }),
        queryClient.invalidateQueries({ queryKey: agentMailboxKeys.all }),
      ])
    },
  })
