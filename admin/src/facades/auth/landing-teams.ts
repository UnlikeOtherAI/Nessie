import { useQuery } from '@tanstack/react-query'
import type { LandingTeam } from '@nessie/schemas'
import { fetchLandingTeams } from '@nessie/sign-in-surface'

import { hasSignedOutSlots } from '../../lib/account-slots'
import { getBaseUrl } from '../../lib/api-client'
import { isAmbientRefreshBlocked } from '../../providers/ambient-refresh-gate'
import { authKeys } from './keys'
import { canReadLandingTeams } from './landing-teams-gate'

/**
 * The teams this browser is signed into, exactly as the homepage lists them:
 * one shared read (`fetchLandingTeams`) over the browser's refresh cookies.
 * Signed out, refused or unreachable is an empty list — and so is a page that
 * may not ask (`canReadLandingTeams`), whatever an earlier read left cached.
 */
export const useLandingTeams = ({ enabled }: { enabled: boolean }): {
  isLoading: boolean
  teams: readonly LandingTeam[]
} => {
  const allowed = enabled && canReadLandingTeams({
    pageOrigin: window.location.origin,
    signedOutHere: isAmbientRefreshBlocked() || hasSignedOutSlots(),
  })
  const query = useQuery<LandingTeam[]>({
    queryKey: authKeys.landingTeams,
    // A build without its own API address reaches the API through this origin.
    queryFn: ({ signal }) => fetchLandingTeams({
      apiOrigin: getBaseUrl() || window.location.origin, fetchImpl: fetch, signal,
    }),
    enabled: allowed,
    staleTime: 30_000,
  })
  return { isLoading: allowed && query.isLoading, teams: allowed ? query.data ?? [] : [] }
}
