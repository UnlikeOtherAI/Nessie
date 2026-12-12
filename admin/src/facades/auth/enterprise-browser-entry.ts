import { OrganizationSsoBrowserEntrySchema } from '@nessie/schemas'
import { useApiClient } from '../../providers/ApiClientProvider'
import { useMutation } from '../../providers/useContentMutation'
import { useTeamContentContext } from '../../providers/useTeamContentContext'
import { assertCurrentTeamContent } from '../../lib/team-content-context'
import { openExternalAuthorizationUrl } from '../../lib/open-external-url'

/** The server chooses the registered web entry; native origins never construct it. */
export const useEnterpriseBrowserEntry = () => {
  const api = useApiClient()
  const context = useTeamContentContext()
  return useMutation({
    mutationFn: async (ssoIntent: string) => {
      const result = await api.post('/api/auth/enterprise-sso/browser-entry', { ssoIntent }, undefined,
        OrganizationSsoBrowserEntrySchema)
      assertCurrentTeamContent(context)
      const destination = await openExternalAuthorizationUrl(result.browserSignInUrl,
        { requireMobileAcknowledgement: true })
      assertCurrentTeamContent(context)
      if (destination === 'browser') window.location.assign(result.browserSignInUrl)
      return result
    },
  })
}
