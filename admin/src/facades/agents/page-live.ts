import { useQuery, useQueryClient } from '@tanstack/react-query'
import { useApiClient } from '../../providers/ApiClientProvider'
import { useTeamContentContext } from '../../providers/useTeamContentContext'
import { runInAdmittedTeamContent } from '../../lib/team-content-context'
import { agentKeys } from './keys'
import { fetchAgentPageLive } from './page-cache'

/** Availability has no change event. One visible-tab fallback also repairs missed status events. */
export const useAgentPageLive = (agentId: string | undefined, enabled: boolean) => {
  const api = useApiClient(), cache = useQueryClient(), content = useTeamContentContext()
  return useQuery({ queryKey: agentKeys.live(agentId, content.generation),
    enabled: enabled && Boolean(agentId) && content.key !== null,
    queryFn: () => runInAdmittedTeamContent(content, () =>
      fetchAgentPageLive(api, cache, agentId ?? '', content.generation)),
    staleTime: Infinity, refetchInterval: 30_000, refetchIntervalInBackground: false,
    refetchOnWindowFocus: false,
  })
}
