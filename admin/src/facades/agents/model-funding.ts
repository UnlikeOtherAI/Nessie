import { useQuery, useQueryClient } from '@tanstack/react-query'
import { AgentModelFundingSchema, SetAgentModelFundingSchema } from '@nessie/schemas'
import type { z } from 'zod'
import { useMutation } from '../../providers/useContentMutation'
import { useApiClient } from '../../providers/ApiClientProvider'
import { accountKeys } from '../accounts/keys'
import { agentKeys } from './keys'
import { useTeamContentContext } from '../../providers/useTeamContentContext'
import { runInAdmittedTeamContent } from '../../lib/team-content-context'

const path = (agentId: string, teamId?: string) =>
  `/api/agents/${encodeURIComponent(agentId)}/model-funding${teamId ? `?teamId=${encodeURIComponent(teamId)}` : ''}`
export const useAgentModelFunding = (agentId: string, teamId?: string, enabled = true) => {
  const client = useApiClient()
  const content = useTeamContentContext()
  const scope = content.generation
  const query = useQuery({ enabled: content.key !== null && enabled,
    queryKey: agentKeys.funding(agentId, teamId, scope), placeholderData: undefined,
    queryFn: () => runInAdmittedTeamContent(content,
      () => client.get(path(agentId, teamId), AgentModelFundingSchema)) })
  return { ...query, data: content.key === null ? undefined : query.data }
}
export const useAssignAgentModelFunding = (agentId: string, teamId?: string) => {
  const client = useApiClient()
  const cache = useQueryClient()
  return useMutation({
    mutationFn: (input: z.infer<typeof SetAgentModelFundingSchema>) =>
      client.put(path(agentId, teamId), input, undefined, AgentModelFundingSchema),
    onSuccess: () => Promise.all([
      cache.invalidateQueries({ queryKey: agentKeys.all }),
      cache.invalidateQueries({ queryKey: accountKeys.all }),
    ]),
  })
}
