import { useQuery, useQueryClient } from '@tanstack/react-query'
import type { ConfigurableTeamSection, TeamSectionPolicy } from '@nessie/schemas'
import { useApiClient } from '../../providers/ApiClientProvider'
import { useMutation } from '../../providers/useContentMutation'
import { teamKeys } from '../team/keys'
import { authKeys } from '../auth/keys'

export function useTeamSectionPolicy(teamId: string, subject?: string) {
  const api = useApiClient()
  const client = useQueryClient()
  const key = teamKeys.sectionPolicy(teamId, subject)
  const query = new URLSearchParams({ teamId, ...(subject ? { subject } : {}) })
  const path = '/api/v1/identity/team/section-access?' + query
  const policy = useQuery({ queryKey: key, queryFn: () => api.get<TeamSectionPolicy>(path) })
  const update = useMutation({
    mutationFn: (body: { section: ConfigurableTeamSection; allowed: boolean | null }) =>
      api.patch<TeamSectionPolicy>(path, body),
    onSuccess: async result => {
      client.setQueryData(key, result)
      await Promise.all([client.invalidateQueries({ queryKey: teamKeys.sectionPolicies(teamId) }),
        client.invalidateQueries({ queryKey: authKeys.me })])
    },
  })
  return { policy, update }
}
