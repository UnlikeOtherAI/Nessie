import { useQuery, useQueryClient } from '@tanstack/react-query'
import type {
  NessieRecruitAccess,
  NessieRecruitHired,
  NessieRecruitSetup,
  NessieRecruitsResponse,
} from '@nessie/schemas'

import { useApiClient } from '../../providers/ApiClientProvider'
import { useMutation } from '../../providers/useContentMutation'
import { agentMailboxKeys } from '../agent-mailbox/keys'
import { agentKeys } from '../agents/keys'
import { recruitKeys } from './keys'

/**
 * Domain facade for the agents Nessie provides (`/api/v1/agents/recruits`,
 * docs/standards/nessie-recruits.md): the shelf, the hire and a hired agent's
 * setup list. The team is the session's; nothing here names one.
 */

export const useNessieRecruits = () => {
  const apiClient = useApiClient()
  return useQuery<NessieRecruitsResponse>({
    queryKey: recruitKeys.list,
    queryFn: () => apiClient.get('/api/v1/agents/recruits'),
  })
}

export const useHireNessieRecruit = () => {
  const apiClient = useApiClient()
  const queryClient = useQueryClient()
  return useMutation({
    // `access` is what the person saw listed and confirmed; the server grants
    // each one they may grant, as them, and leaves the rest on the setup list.
    mutationFn: (input: { key: string; access?: readonly NessieRecruitAccess[] }) =>
      apiClient.post<NessieRecruitHired>(`/api/v1/agents/recruits/${encodeURIComponent(input.key)}/hire`,
        input.access?.length ? { access: input.access } : {}),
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
    queryFn: () => apiClient.get(`/api/v1/agents/recruits/agents/${encodeURIComponent(agentId ?? '')}/setup`),
  })
}

/** Give one access the recruit's job needs, or take it away; answers the agent's new setup list. */
export const useSetNessieRecruitAccess = (agentId: string) => {
  const apiClient = useApiClient()
  const queryClient = useQueryClient()
  return useMutation({
    mutationFn: (input: { access: NessieRecruitAccess; enabled: boolean }) =>
      apiClient.put<NessieRecruitSetup>(
        `/api/v1/agents/recruits/agents/${encodeURIComponent(agentId)}/access/${encodeURIComponent(input.access)}`,
        { enabled: input.enabled },
      ),
    onSuccess: async (setup) => {
      queryClient.setQueryData(recruitKeys.setup(agentId), setup)
      // The agent's Access tab reads the same policy; allowing its emails turns its mailbox on.
      await Promise.all([
        queryClient.invalidateQueries({ queryKey: agentKeys.all }),
        queryClient.invalidateQueries({ queryKey: agentMailboxKeys.all }),
      ])
    },
  })
}
