import { useQuery, useQueryClient } from '@tanstack/react-query'
import type {
  NessieRecruitHired,
  NessieRecruitKey,
  NessieRecruitSetup,
  NessieRecruitsResponse,
} from '@nessie/schemas'

import { useApiClient } from '../../providers/ApiClientProvider'
import { useMutation } from '../../providers/useContentMutation'
import { agentKeys } from '../agents/keys'
import { recruitKeys } from './keys'

/**
 * Domain facade for the agents Nessie provides (`/api/recruits`,
 * docs/standards/nessie-recruits.md): the shelf, the hire and a hired agent's
 * setup list. The team is the session's; nothing here names one.
 */

export const useNessieRecruits = () => {
  const apiClient = useApiClient()
  return useQuery<NessieRecruitsResponse>({
    queryKey: recruitKeys.list,
    queryFn: () => apiClient.get('/api/recruits'),
  })
}

export const useHireNessieRecruit = () => {
  const apiClient = useApiClient()
  const queryClient = useQueryClient()
  return useMutation({
    mutationFn: (key: NessieRecruitKey) =>
      apiClient.post<NessieRecruitHired>(`/api/recruits/${encodeURIComponent(key)}/hire`, {}),
    onSuccess: async () => {
      // The shelf's "In this team" and the agents list both changed.
      await Promise.all([
        queryClient.invalidateQueries({ queryKey: recruitKeys.all }),
        queryClient.invalidateQueries({ queryKey: agentKeys.all }),
      ])
    },
  })
}

/** Null `recruitKey` means the agent is not a hired recruit, and there is no list. */
export const useNessieRecruitSetup = (agentId: string | undefined) => {
  const apiClient = useApiClient()
  return useQuery<NessieRecruitSetup>({
    enabled: Boolean(agentId),
    queryKey: recruitKeys.setup(agentId),
    queryFn: () => apiClient.get(`/api/recruits/agents/${encodeURIComponent(agentId ?? '')}/setup`),
  })
}
