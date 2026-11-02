import { keepPreviousData, useQuery } from '@tanstack/react-query'
import { ApiClientError } from '@nessie/client-core'

import { tenantHostKeys } from './keys'
import { useApiClient } from '../../providers/ApiClientProvider'
import { resolveTenantHost, type TenantTeam } from '../../lib/tenant-host'
import { currentTeamPath, tenantTeamQuery } from '../../lib/team-path'
export type { TenantHost, TenantOrganisation, TenantTeam } from '../../lib/tenant-host'

/**
 * Public organisation resolution and authenticated team-path admission are
 * separate. The first supplies branding before sign-in; the second names only
 * a team the caller currently holds. Shared browser entry and local installs
 * have no tenant. Legacy two-label hosts remain readable during migration.
 */

/**
 * A hostname that could not possibly be a tenant host.
 *
 * A tenant host is at least `<something>.<base domain>`, and a base domain is
 * itself at least two labels — so anything with fewer than two labels, a bare
 * IP, or `localhost` is out. This is a cheap negative filter that keeps local
 * development and the end-to-end suites from making a request that can only
 * ever answer "no"; the server still decides, against its configured base
 * domain, for everything that gets past it.
 */
const couldBeTenantHost = (hostname: string): boolean => {
  if (!hostname || hostname === 'localhost') return false
  if (/^\d+\.\d+\.\d+\.\d+$/.test(hostname) || hostname.startsWith('[')) return false
  return hostname.split('.').filter(Boolean).length >= 2
}

export const useTenantHost = () => {
  const hostname = typeof window === 'undefined' ? '' : window.location.hostname
  const enabled = couldBeTenantHost(hostname)

  return useQuery({
    queryKey: tenantHostKeys.resolve(hostname),
    enabled,
    // The answer cannot change while the page is open — the hostname is fixed
    // for the document — so never refetch it.
    staleTime: Infinity,
    gcTime: Infinity,
    // Retry one dropped read before the gate offers recovery. A failed public
    // lookup never establishes that the browser is on the ordinary host.
    retry: 1,
    placeholderData: keepPreviousData,
    queryFn: () =>
      // This is a public hostname lookup. A stale bearer must not turn its
      // answer into a session refresh or hide the tenant's sign-in doorway.
      resolveTenantHost(hostname),
  })
}

/**
 * The ids of the team this hostname opens for the caller. Requires a session;
 * null without one, for a team they are not in, and on an organisation's
 * address where they have no team or several.
 */
export const useTenantTeam = (enabled: boolean) => {
  const apiClient = useApiClient()
  const hostname = typeof window === 'undefined' ? '' : window.location.hostname

  return useQuery({
    queryKey: tenantHostKeys.team(hostname, currentTeamPath().slice(1) || null),
    enabled: enabled && couldBeTenantHost(hostname),
    staleTime: Infinity,
    gcTime: Infinity,
    // An unavailable resolver is different from a verified no-team answer.
    // One bounded retry recovers a dropped upstream read on a cold link.
    retry: (failureCount, error) => failureCount < 1 && error instanceof ApiClientError && error.status === 503,
    placeholderData: keepPreviousData,
    queryFn: () =>
      apiClient.get<{ team: TenantTeam | null }>(
        tenantTeamQuery(hostname, currentTeamPath().slice(1) || null),
      ),
  })
}

/**
 * Where a team lives, as a URL, or null.
 *
 * Null means that no address was returned. Unavailable reads throw so a caller
 * can offer retry without treating an outage as a verified absence.
 */
export const fetchTeamHostUrl = async (
  apiClient: { get: <T>(path: string) => Promise<T> },
  teamId: string,
  options: { throwOnError?: boolean } = {},
): Promise<string | null> => {
  try {
    const { url } = await apiClient.get<{ url: string | null }>(
      `/api/hosts/address?teamId=${encodeURIComponent(teamId)}&shape=path`,
    )
    return url ?? null
  } catch (error) {
    if (options.throwOnError) throw error
    return null
  }
}
