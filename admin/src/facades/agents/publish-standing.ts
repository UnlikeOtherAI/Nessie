import { useQuery, useQueryClient } from '@tanstack/react-query'
import { AgentPublicationStandingSchema } from '@nessie/schemas'
import { useApiClient } from '../../providers/ApiClientProvider'
import { useTeamContentContext } from '../../providers/useTeamContentContext'
import { runInAdmittedTeamContent } from '../../lib/team-content-context'
import { useCompositeRefusalSubscription } from '../composite-cache'
import { agentKeys } from './keys'

/** The header's canonical permission verdict, independent of the deferred origin section. */
export const useAgentPublishStanding = (agentId: string, enabled: boolean) => {
  const api = useApiClient()
  const content = useTeamContentContext()
  const cache = useQueryClient()
  const key = agentKeys.publishStanding(agentId, content.generation)
  const subscribed = useCompositeRefusalSubscription(cache, key, enabled && content.key !== null)
  return useQuery({ queryKey: key, enabled: enabled && content.key !== null, subscribed,
    staleTime: Infinity, retryOnMount: false,
    queryFn: () => runInAdmittedTeamContent(content,
      () => api.get(`/api/agents/${encodeURIComponent(agentId)}/publish-standing`, AgentPublicationStandingSchema)) })
}
