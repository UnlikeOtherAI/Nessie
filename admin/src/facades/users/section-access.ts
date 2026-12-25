import type { ConfigurableTeamSection, TeamSectionPolicy } from '@nessie/schemas'
import { withQueryParams } from '../../lib/url'
import { teamKeys } from '../team/keys'
import { authKeys } from '../auth/keys'
import { useApiMutation, useApiQuery } from '../shared/api-hooks'

export function useTeamSectionPolicy(teamId: string, subject?: string) {
  const key = teamKeys.sectionPolicy(teamId, subject)
  const path = withQueryParams('/api/v1/identity/team/section-access', { teamId, subject })
  const policy = useApiQuery<TeamSectionPolicy>({ path, queryKey: key, enabled: teamId !== '' })
  const update = useApiMutation<TeamSectionPolicy, { section: ConfigurableTeamSection; allowed: boolean | null }>({
    mutationFn: (api, body) => api.patch<TeamSectionPolicy>(path, body),
    onSuccess: async (result, _vars, { queryClient }) => {
      queryClient.setQueryData(key, result)
      await Promise.all([
        queryClient.invalidateQueries({ queryKey: teamKeys.sectionPolicies(teamId) }),
        queryClient.invalidateQueries({ queryKey: authKeys.me }),
      ])
    },
  })
  return { policy, update }
}
