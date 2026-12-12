import { useQuery } from '@tanstack/react-query'
import { OrganizationSsoManagementContinuationSchema, OrganizationSsoStatusSchema } from '@nessie/schemas'
import { useIsOrganizationAdmin } from '../auth/hooks'
import { useApiClient } from '../../providers/ApiClientProvider'
import { useAuthSession } from '../../providers/AuthSessionProvider'
import { useMutation } from '../../providers/useContentMutation'
import { useTeamContentContext } from '../../providers/useTeamContentContext'
import { assertCurrentTeamContent } from '../../lib/team-content-context'
import { openExternalAuthorizationUrl } from '../../lib/open-external-url'
import { organizationKeys } from './keys'
import { ApiClientError, type ApiClient } from '@nessie/client-core'

const endpoint = '/api/v1/identity/organizations/current/sso'

export const organizationSsoQueryOptions = (api: ApiClient, allowed: boolean,
  organizationId?: string, userId?: string, sessionId?: string) => ({
  enabled: allowed,
  queryKey: organizationKeys.sso(organizationId, userId, sessionId),
  queryFn: async () => {
    if (!allowed) throw new ApiClientError('Organisation administration is required', 'FORBIDDEN', 403)
    return api.get(endpoint, OrganizationSsoStatusSchema)
  },
  staleTime: 0,
  refetchOnWindowFocus: true,
  retry: false,
})

export const useOrganizationSso = () => {
  const api = useApiClient()
  const { me } = useAuthSession()
  const allowed = useIsOrganizationAdmin()
  return useQuery(organizationSsoQueryOptions(api, allowed,
    me?.context.organizationId, me?.user.id, me?.session.sessionId))
}

export const useOpenOrganizationSso = () => {
  const api = useApiClient()
  const context = useTeamContentContext()
  return useMutation({
    mutationFn: async () => {
      const result = await api.post(`${endpoint}/management-continuation`, {}, undefined,
        OrganizationSsoManagementContinuationSchema)
      assertCurrentTeamContent(context)
      // The server pins the exact UOA origin/path. No return URL or bearer is browser-authored.
      const destination = await openExternalAuthorizationUrl(result.managementUrl,
        { requireMobileAcknowledgement: true })
      assertCurrentTeamContent(context)
      if (destination === 'browser') window.location.assign(result.managementUrl)
      return result
    },
  })
}
