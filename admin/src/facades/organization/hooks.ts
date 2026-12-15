import { useQuery } from '@tanstack/react-query'
import type { OrganizationTheme } from '@nessie/schemas'
import type { OrganizationSummary } from '../../lib/api-client'
import { useApiClient } from '../../providers/ApiClientProvider'
import { useAuthSession } from '../../providers/AuthSessionProvider'
import { adminQueryClient } from '../../providers/QueryProvider'
import { useSessionQueryClient } from '../../providers/session-query-client'
import { useApiMutation } from '../shared/api-hooks'
import { organizationKeys, themeSettingsKeys } from './keys'

export const useCurrentOrganization = (enabled = true) => {
  const apiClient = useApiClient()
  const { sessionState, startupSettled } = useAuthSession()
  const queryClient = useSessionQueryClient()

  return useQuery<OrganizationSummary>({
    enabled: enabled && sessionState === 'authenticated' && startupSettled !== false,
    queryKey: organizationKeys.current,
    queryFn: () => apiClient.get('/api/v1/identity/organizations/current'),
  }, queryClient)
}

export type OrganizationAdministrationStatus = OrganizationSummary['administration']['status']

export const useOrganizationAdministration = (): OrganizationAdministrationStatus | undefined =>
  useCurrentOrganization().data?.administration.status

const usePatchOrganization = <TVariables,>(
  body: (value: TVariables) => Record<string, unknown>,
  alsoInvalidateAdmin = false,
) => {
  const sessionClient = useSessionQueryClient()
  return useApiMutation<OrganizationSummary, TVariables>({
    mutationFn: (apiClient, value) => apiClient.patch<OrganizationSummary>('/api/v1/identity/organizations/current', body(value)),
    onSuccess: () => {
      void sessionClient.invalidateQueries({ queryKey: organizationKeys.current })
      if (alsoInvalidateAdmin) {
        void adminQueryClient.invalidateQueries({ queryKey: themeSettingsKeys.all })
        void adminQueryClient.invalidateQueries({ queryKey: organizationKeys.current })
      }
    },
  })
}

export const useUpdateOrganizationLogo = () =>
  usePatchOrganization<string | null>((logoAttachmentId) => ({ logoAttachmentId }))

export const useUpdateOrganization = () =>
  usePatchOrganization<{ name: string }>(({ name }) => ({ name }))

export const useUpdateOrganizationTheme = () =>
  usePatchOrganization<OrganizationTheme | null>((theme) => ({ theme }), true)
