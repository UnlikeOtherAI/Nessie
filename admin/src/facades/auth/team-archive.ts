import { useQuery } from '@tanstack/react-query'
import { useApiClient } from '../../providers/ApiClientProvider'
import { useAuthSession } from '../../providers/AuthSessionProvider'
import { authKeys } from './keys'

/** A display verdict only. Every archive action rechecks live UOA authority. */
export const useTeamArchiveAccess = () => {
  const api = useApiClient()
  const { me } = useAuthSession()
  const teamId = me?.context.teamId
  return useQuery({
    queryKey: authKeys.teamArchiveAccess(me?.user.id, me?.context.organizationId, teamId),
    enabled: me?.auth.providerType === 'uoa' && !!teamId,
    queryFn: () => api.get<{ visible: boolean; canArchive: boolean }>(`/api/v1/identity/teams/${encodeURIComponent(teamId!)}/archive/access`),
    retry: false,
    refetchInterval: 30_000,
  })
}
