import { useQuery, useQueryClient } from '@tanstack/react-query'
import { useApiClient } from '../../providers/ApiClientProvider'
import { useMutation } from '../../providers/useContentMutation'
import { agentAccessKeys } from './keys'

type Choices = {
  grants: { id: string; environmentId: string; agentId: string }[]
  environments: { label: string; routeKey: string; environmentId: string }[]
  sponsors: { id: string; name: string }[]
}
type Approval = { routeKey: string; environmentId: string; agentId: string }

export function useProgramT3LaunchGrants(credentialId: string, teamId: string | undefined) {
  const api = useApiClient()
  const cache = useQueryClient()
  const path = `/api/v1/integrations/mcp/agent-access/credentials/${encodeURIComponent(credentialId)}/t3-launch-grants`
  const queryKey = agentAccessKeys.credentialT3LaunchGrants(credentialId, teamId)
  const refresh = () => cache.invalidateQueries({ queryKey })
  const choices = useQuery({ queryKey, enabled: Boolean(teamId), queryFn: () => api.get<Choices>(path) })
  const approve = useMutation({
    mutationFn: (input: Approval) => api.post(path, { ...input, teamId }), onSuccess: refresh,
  })
  const revoke = useMutation({ mutationFn: (grantId: string) =>
    api.delete(`${path}/${encodeURIComponent(grantId)}`, {}), onSuccess: refresh })
  return { choices, approve, revoke }
}
