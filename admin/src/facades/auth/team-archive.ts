import { useShellReadPolicy, useShellQuerySubscription } from '../realtime/shell-read-policy'
import { useQuery } from '@tanstack/react-query'
import { useApiClient } from '../../providers/ApiClientProvider'
import { useAuthSession } from '../../providers/AuthSessionProvider'
import { authKeys } from './keys'

/** A display verdict only. Every archive action rechecks live UOA authority. */
export const useTeamArchiveAccess = () => {
  const policy = useShellReadPolicy()
  const api = useApiClient()
  const { me } = useAuthSession()
  const teamId = me?.context.teamId
  return useQuery({
    ...useShellQuerySubscription(authKeys.teamArchiveAccess(me?.user.id, me?.context.organizationId, teamId)),
    queryKey: authKeys.teamArchiveAccess(me?.user.id, me?.context.organizationId, teamId),
    enabled: policy.attentionEnabled && me?.auth.providerType === 'uoa' && !!teamId,
    queryFn: () => api.get<{ visible: boolean; canArchive: boolean }>(`/api/teams/${encodeURIComponent(teamId!)}/archive/access`),
    retry: false,
    refetchInterval: policy.attentionPolling ? 30_000 : false,
  })
}
