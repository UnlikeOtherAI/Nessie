import { useQuery } from '@tanstack/react-query'

import type { AgentRecord } from '../../lib/api-client'
import { useApiClient } from '../../providers/ApiClientProvider'
import { inferenceModelKeys } from './keys'

/**
 * The agents still running on one provider/model pair that this person may
 * see (`GET /api/agents/pinned`), at the organisation or, with `teamId`, in
 * one team — the list a catalogue row's agent count opens.
 */
export const usePinnedAgents = (
  pair: { model: string; provider: string } | null,
  teamId: string | null,
) => {
  const api = useApiClient()
  return useQuery<AgentRecord[]>({
    enabled: pair !== null,
    // Never another pair's agents under this pair's name, even for a frame.
    placeholderData: undefined,
    queryFn: () => {
      const search = new URLSearchParams({ model: pair?.model ?? '', provider: pair?.provider ?? '' })
      if (teamId) search.set('teamId', teamId)
      return api.get(`/api/v1/agents/pinned?${search.toString()}`)
    },
    queryKey: inferenceModelKeys.pinnedAgents(pair?.provider ?? '', pair?.model ?? '', teamId),
  })
}
