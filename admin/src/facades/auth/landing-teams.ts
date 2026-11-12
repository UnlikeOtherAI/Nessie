import { useQuery } from '@tanstack/react-query'
import type { LandingTeam } from '@nessie/schemas'
import { fetchLandingTeams, NESSIE_WEBSITE_ORIGIN } from '@nessie/sign-in-surface'

import { getBaseUrl } from '../../lib/api-client'
import { authKeys } from './keys'

/**
 * Whether this page may ask for the signed-in team list at all.
 *
 * `GET /api/auth/landing-teams` answers the website's own origins and refuses
 * every other one, the app's included (docs/standards/team-hosts.md). The
 * sign-in page is on that origin only where the website serves it
 * (nessie.works/login); a native shell, a local install and an enterprise host
 * would each make a request that can only be refused, so they do not ask.
 */
export const canReadLandingTeams = (pageOrigin: string): boolean => pageOrigin === NESSIE_WEBSITE_ORIGIN

/**
 * The teams this browser is signed into, exactly as the homepage lists them:
 * one shared read (`fetchLandingTeams`) over the browser's refresh cookies.
 * Signed out, refused or unreachable is an empty list.
 */
export const useLandingTeams = ({ enabled }: { enabled: boolean }) =>
  useQuery<LandingTeam[]>({
    queryKey: authKeys.landingTeams,
    // A build without its own API address reaches the API through this origin.
    queryFn: ({ signal }) => fetchLandingTeams({
      apiOrigin: getBaseUrl() || window.location.origin, fetchImpl: fetch, signal,
    }),
    enabled: enabled && canReadLandingTeams(window.location.origin),
    staleTime: 30_000,
  })
