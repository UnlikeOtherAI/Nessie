import { useQueryClient } from '@tanstack/react-query'
import type { SetAgentFinancialBoundaryBody } from '@nessie/schemas'

import type { AgentRecord } from '../../lib/api-client'
import { useApiClient } from '../../providers/ApiClientProvider'
import { useMutation } from '../../providers/useContentMutation'
import { agentKeys } from './keys'

/**
 * Turn the drafts-only boundary on for an agent. There is no off: the server
 * has no route that writes it back, so neither does this
 * (docs/standards/financial-boundary.md).
 */
export const useSetAgentDraftsOnly = () => {
  const apiClient = useApiClient()
  const queryClient = useQueryClient()

  return useMutation({
    mutationFn: (agentId: string) => {
      const body: SetAgentFinancialBoundaryBody = { boundary: 'drafts_only' }
      return apiClient.put<AgentRecord>(`/api/agents/${agentId}/financial-boundary`, body)
    },
    // The Access tab says why it could not be turned on, beside the switch.
    onError: () => undefined,
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: agentKeys.all })
    },
  })
}
