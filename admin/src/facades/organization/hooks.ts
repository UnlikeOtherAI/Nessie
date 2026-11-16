import { useQuery } from '@tanstack/react-query'
import { adminQueryClient } from '../../providers/QueryProvider'
import { useMutation } from '../../providers/useContentMutation'
import type { OrganizationTheme } from '@nessie/schemas'
import type { OrganizationSummary } from '../../lib/api-client'
import { organizationKeys, themeSettingsKeys } from './keys'
import { useApiClient } from '../../providers/ApiClientProvider'
import { useAuthSession } from '../../providers/AuthSessionProvider'
import { useSessionQueryClient } from '../../providers/session-query-client'
import { useShellBootRefusalSubscription } from '../auth/shell-boot'

export const useCurrentOrganization = () => {
  const apiClient = useApiClient()
  const { sessionState, startupSettled } = useAuthSession()
  // The same organisation whichever team is showing: one entry, in the
  // session's client, not one per content generation (session-query-client.ts).
  const queryClient = useSessionQueryClient()
  const enabled = sessionState === 'authenticated' && startupSettled !== false
  const subscribed = useShellBootRefusalSubscription(queryClient, organizationKeys.current, enabled)

  return useQuery<OrganizationSummary>({
    // ThemeProvider observes this to paint the organisation's palette, so it
    // must not fire on the sign-in screen, which has no session to answer with.
    enabled, subscribed,
    queryKey: organizationKeys.current,
    retryOnMount: false,
    queryFn: () => apiClient.get('/api/organizations/current'),
  }, queryClient)
}

export type OrganizationAdministrationStatus = OrganizationSummary['administration']['status']

/**
 * Whether the signed-in person may administer the organisation: the standing
 * the administrator-authored settings (AI on people's own computers) and the
 * Organisation section's own routes require. `undefined` while it loads.
 *
 * The server decides it, and with the one resolver those routes use
 * (`resolveOrganizationAdministrationAccess`): on an organisation bound to the
 * sign-in provider, that provider's live capability; on an unbound local
 * install, the local owner or admin role. `/api/organizations/current` answers
 * with that same resolver, so this is read, never re-derived from roles — a
 * local admin is allowed here exactly where the routes allow them, and a
 * second derivation could only drift from the first.
 */
export const useOrganizationAdministration = (): OrganizationAdministrationStatus | undefined =>
  useCurrentOrganization().data?.administration.status

// Owners/admins set (or clear, with `null`) the org-wide round logo. Invalidates
// the cached summary so the Logo panel and sidebar badge re-render immediately.
export const useUpdateOrganizationLogo = () => {
  const apiClient = useApiClient()
  const queryClient = useSessionQueryClient()

  return useMutation({
    mutationFn: (logoAttachmentId: string | null) =>
      apiClient.patch<OrganizationSummary>('/api/organizations/current', { logoAttachmentId }),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: organizationKeys.current })
    },
  })
}

// Owners/admins rename the organisation. Invalidates the cached summary so the
// org name re-renders everywhere it is shown.
export const useUpdateOrganization = () => {
  const apiClient = useApiClient()
  const queryClient = useSessionQueryClient()

  return useMutation({
    mutationFn: (input: { name: string }) =>
      apiClient.patch<OrganizationSummary>('/api/organizations/current', { name: input.name }),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: organizationKeys.current })
    },
  })
}

/**
 * Owners/admins save (or clear, with `null`) the organisation's colour scheme.
 *
 * Saving is what makes it the default — there is no separate switch — so the
 * summary is invalidated to repaint everyone's shell and refresh the theme card
 * on the Colours panel.
 */
export const useUpdateOrganizationTheme = () => {
  const apiClient = useApiClient()
  const queryClient = useSessionQueryClient()

  return useMutation({
    mutationFn: (theme: OrganizationTheme | null) =>
      apiClient.patch<OrganizationSummary>('/api/organizations/current', { theme }),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: organizationKeys.current })
      void adminQueryClient.invalidateQueries({ queryKey: themeSettingsKeys.all })
      void adminQueryClient.invalidateQueries({ queryKey: organizationKeys.current })
    },
  })
}
