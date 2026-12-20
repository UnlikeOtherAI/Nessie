import { useOpenRoute } from '../navigation/useOpenRoute'
import { useCallback } from 'react'


import { fetchTeamHostUrl, useTenantHost } from '../facades/team/tenant-host'
import { createSessionAuthClient } from '../lib/api-client'
import { prepareTenantDocumentNavigation } from '../lib/tenant-session-handoff'
import { tenantHandoffNavigation } from '../lib/browser-handoff'
import {
  isNativeShell,
  resolveTeamSwitchDestination,
  TEAM_LANDING_PATH,
} from '../lib/tenant-navigation'
import { useAuthSession } from './AuthSessionProvider'
import { currentTeamPath } from '../lib/team-path'
import { useEntryDeparture } from './EntryStageProvider'

/**
 * Every in-app team switch uses this policy after the server has switched.
 * Address reads use the newly selected bearer. The organisation portal calls
 * the same policy directly because it renders above the router.
 *
 * A switch that already answered with a verified `tenantHandoff`
 * (lib/browser-handoff.ts) is followed as it stands: the server resolved the
 * address and minted the proof with the switch, so neither is asked for again.
 * On the same origin the proof is not needed and is left off.
 *
 * A team's address is another document, so landing there is a departure
 * (EntryStageProvider.tsx): the waiting card stays up until the browser
 * goes, and the shell this document was showing does not start again under
 * the switched session.
 */
export const useTeamSwitchNavigation = (): (
  (teamId: string, landingPath?: string, isCurrent?: () => boolean, tenantHandoffUrl?: string | null)
    => Promise<'document' | 'route' | undefined>
) => {
  // The address is read with the bearer the switch just produced, not the one
  // this render was given: after a switch to another signed-in account, the
  // previous account's bearer cannot look up the new account's team.
  const { admission, readCurrentToken, refreshAccessToken, sessionMode } = useAuthSession()
  const navigate = useOpenRoute()
  // Which hostname this is. A tenant host serves the app, but only for its own
  // team, so a switch to any other team has to leave it.
  const { data: tenantHost } = useTenantHost()
  const depart = useEntryDeparture()

  return useCallback(async (teamId: string, landingPath = TEAM_LANDING_PATH, isCurrent = () => true,
    tenantHandoffUrl: string | null = null): Promise<'document' | 'route' | undefined> => {
    if (!isCurrent()) return
    let href = tenantHandoffUrl && !isNativeShell() ? tenantHandoffNavigation(tenantHandoffUrl) : null
    if (!href) {
      const sessionAuth = { admission, refreshAccessToken, sessionMode }
      const destination = await resolveTeamSwitchDestination({
        // Only meaningful on a tenant host — on the canonical origin the app is
        // already where it belongs and nothing needs an origin to leave for.
        canonicalOrigin: tenantHost?.signInOrigin ?? null,
        currentHost: window.location.host,
        currentHostIsTenant: Boolean(tenantHost?.kind),
        currentHostServesApp: true,
        currentTeamPrefix: currentTeamPath(),
        fetchTeamUrl: () => fetchTeamHostUrl(createSessionAuthClient(readCurrentToken(), sessionAuth), teamId, {
          throwOnError: landingPath !== TEAM_LANDING_PATH,
        }),
        inNativeShell: isNativeShell(),
        landingPath,
      })
      if (!isCurrent()) return
      if (destination.kind === 'none') throw new Error('The team address is unavailable.')
      if (destination.kind === 'in-app') {
        void navigate(destination.path, { replace: true })
        return 'route'
      }
      href = await prepareTenantDocumentNavigation(destination.href, readCurrentToken(), sessionAuth)
      if (!isCurrent()) return
    }
    depart(href)
    return 'document'
  }, [admission, depart, navigate, readCurrentToken, refreshAccessToken, sessionMode, tenantHost])
}
