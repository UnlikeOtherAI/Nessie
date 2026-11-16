import { useCompositeRefusalSubscription } from '../composite-cache'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import { AgentModelFundingSchema, type AgentModelTier } from '@nessie/schemas'
import { useMutation } from '../../providers/useContentMutation'
import { useApiClient } from '../../providers/ApiClientProvider'
import { accountKeys } from '../accounts/keys'
import { agentKeys } from './keys'
import { useTeamContentContext } from '../../providers/useTeamContentContext'
import { runInAdmittedTeamContent } from '../../lib/team-content-context'

/**
 * What a person chooses for an agent they fund: one of their own models, a
 * model on their own computer through its approved binding, or — for a
 * built-in's private choice — one of the organisation's tiers. `null`
 * withdraws the choice.
 */
export type AgentModelFundingSelection =
  | { localInferenceBindingId?: string; model: string; provider: string; subscriptionId?: string }
  | { modelTier: AgentModelTier }

const path = (agentId: string, teamId?: string) =>
  `/api/agents/${encodeURIComponent(agentId)}/model-funding${teamId ? `?teamId=${encodeURIComponent(teamId)}` : ''}`
export const useAgentModelFunding = (agentId: string, teamId?: string, enabled = true) => {
  const client = useApiClient()
  const content = useTeamContentContext()
  const scope = content.generation
  const cache = useQueryClient()
  const subscribed = useCompositeRefusalSubscription(cache, agentKeys.funding(agentId, teamId, scope),
    content.key !== null && enabled)
  const query = useQuery({ enabled: subscribed && content.key !== null && enabled,
    queryKey: agentKeys.funding(agentId, teamId, scope), placeholderData: undefined,
    staleTime: Infinity, retryOnMount: false,
    queryFn: () => runInAdmittedTeamContent(content,
      () => client.get(path(agentId, teamId), AgentModelFundingSchema)) })
  return { ...query, data: content.key === null ? undefined : query.data }
}
export const useAssignAgentModelFunding = (agentId: string, teamId?: string) => {
  const client = useApiClient()
  const cache = useQueryClient()
  return useMutation({
    mutationFn: (input: { expectedVersion: string | null; selection: AgentModelFundingSelection | null }) =>
      client.put(path(agentId, teamId), input, undefined, AgentModelFundingSchema),
    onSuccess: () => Promise.all([
      cache.invalidateQueries({ queryKey: agentKeys.all }),
      cache.invalidateQueries({ queryKey: accountKeys.all }),
    ]),
  })
}
