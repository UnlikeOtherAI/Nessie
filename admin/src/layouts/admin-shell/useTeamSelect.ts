import { useOpenRoute } from '../../navigation/useOpenRoute'
import { useCallback, useState } from 'react'
import { AuthSessionApiError, type SessionPayload } from '@nessie/client-core'

import { useTranslation } from 'react-i18next'

import { importedSessionScopeMessage } from '../../lib/imported-session-policy'
import { readTenantHandoffUrl } from '../../lib/browser-handoff'
import { createExternalAuthAttempt, ExternalAuthLaunchError } from '../../lib/external-auth-diagnostics'
import { startTeamSwitchReauthorization } from '../../lib/external-auth'
import type { Team } from '../../lib/teams'
import { isNativeShell } from '../../lib/tenant-navigation'
import { useTeamSwitchNavigation } from '../../providers/useTeamSwitchNavigation'
import { useAuthSession } from '../../providers/AuthSessionProvider'
import { useTheme } from '../../providers/ThemeProvider'
import { recoverTeamSwitchFailure } from '../../lib/team-switch-recovery'
import { teamSwitchFailureMessage } from '../../lib/team-switch-message'
import type { TeamDeparture } from './useTeamOpening'
import { useSharedTeamOpening } from './TeamOpeningProvider'

type TeamSelectionSource = { userId: string | undefined; slot: string | null }

/** How long a switch waits before asking a busy UOA once more. */
const TEAM_SESSION_RETRY_MS = 1_500

/**
 * Choosing a row in the team switcher.
 *
 * Local sessions re-scope through `switch-context`; renewable UOA sessions
 * use a server-authorized in-app team switch, so local and signed UOA team
 * scopes cannot drift. A team another signed-in account reaches first makes
 * that account current, then — unless it is where that account already is —
 * switches team the same way, with the same recovery.
 */
export const useTeamSelect = ({ activeTeamId, onDone }: {
  activeTeamId: string | null
  onDone: () => void
}) => {
  const { t } = useTranslation('shell')
  const { me, readCurrentAccountSlot, readCurrentUserId, reconcileSession, recoveryExchange,
    sessionMode, switchAccount, switchContext, switchUoaTeam } = useAuthSession()
  const landInTeam = useTeamSwitchNavigation()
  const { signInTheme } = useTheme()
  const navigate = useOpenRoute()
  const { openingTeam, begin, complete, isCurrent: isAttemptCurrent } = useSharedTeamOpening()
  const [error, setError] = useState<string | null>(null)
  const sourceMatches = useCallback((source: TeamSelectionSource): boolean =>
    readCurrentAccountSlot() === source.slot && readCurrentUserId() === source.userId,
  [readCurrentAccountSlot, readCurrentUserId])

  // A team UOA cannot open from this sign-in, or an ended sign-in, is refused
  // and recovered below in the browser. UOA busy for a moment is retried once;
  // if it still cannot answer, the switch falls back to the ordinary path, so a
  // failure here is never worse than switching was before.
  const openTeamSession = useCallback(async (
    open: () => Promise<SessionPayload>, isCurrent: () => boolean,
  ): Promise<SessionPayload | null> => {
    for (let attempt = 0; ; attempt += 1) {
      try {
        return await open()
      } catch (error) {
        const code = error instanceof AuthSessionApiError ? error.code : undefined
        if (code === 'TEAM_SESSION_OWN_TEAM') return null
        const transient = code === 'TEAM_SWITCH_UNAVAILABLE' || code === 'TEAM_SWITCH_CONFLICT'
        if (!transient || !isCurrent()) throw error
        if (attempt > 0) return null
        await new Promise((resolve) => setTimeout(resolve, TEAM_SESSION_RETRY_MS))
      }
    }
  }, [])

  const land = useCallback(async (team: Team, isCurrent: () => boolean,
    tenantHandoffUrl: string | null = null): Promise<TeamDeparture | undefined> => {
    if (!isCurrent()) return
    // On a deployment that routes tenants by hostname the address bar has to
    // follow the switch, otherwise somebody lands in a different team while
    // the URL still names the old one and copying that link sends a colleague
    // to the wrong place. A local session has no tenant address to follow and
    // cannot be on a tenant host, so it simply routes.
    if (team.uoaTeam) {
      const departure = await landInTeam(team.teamId, undefined, isCurrent, tenantHandoffUrl)
      if (!departure || !isCurrent()) return
      onDone()
      return departure
    }
    void navigate('/channels', { replace: true })
    onDone()
    return 'route'
  }, [landInTeam, navigate, onDone])

  const switchTeam = useCallback(async (
    team: Team, providerId: string | undefined, source: TeamSelectionSource, attempt: number,
  ): Promise<TeamDeparture | undefined> => {
    const isCurrent = () => isAttemptCurrent(attempt) && sourceMatches(source)
    if (!isCurrent()) return
    const diagnostics = createExternalAuthAttempt()
    diagnostics.stage('switch')
    try {
      let tenantHandoffUrl: string | null = null
      if (team.uoaTeam) {
        // UOA issues the target's session from the sign-in this session already
        // holds, with no browser; only the session's own UOA team is a plain
        // rotation. Either answer carries the team's address and a ready
        // handoff, so landing does not ask for either (lib/browser-handoff.ts).
        const target = { organizationId: team.organizationId, teamId: team.teamId }
        const opened = source.userId
          ? await openTeamSession(() => recoveryExchange({ teamSession: true, activeTeamHandoff: true },
            target, source.userId!), isCurrent)
          : null
        tenantHandoffUrl = readTenantHandoffUrl(opened
          ?? await switchUoaTeam({ ...target, browserHandoff: true }))
      } else {
        await switchContext({
          organizationId: team.organizationId,
          projectId: team.projectId,
          teamId: team.teamId,
        })
      }
      if (!isCurrent()) return
      return await land(team, isCurrent, tenantHandoffUrl)
    } catch (switchError) {
      if (!isCurrent()) return
      diagnostics.observe('switch', switchError)
      const recovery = await recoverTeamSwitchFailure({
        currentTeam: null,
        error: switchError,
        reconcileSession: async () => {
          diagnostics.stage('reconcile')
          try {
            const payload = await reconcileSession()
            diagnostics.observe('reconcile', undefined, !payload)
            if (!payload) diagnostics.fail(new ExternalAuthLaunchError('reconcile', 'session-required'))
            return payload
          } catch (error) {
            diagnostics.observe('reconcile', error)
            diagnostics.fail(error)
            throw error
          }
        },
        targetTeam: team,
        translate: (key, values) => t(key, values),
      })
      if (!isCurrent()) return
      if (recovery.outcome === 'switched') {
        // The switch had in fact landed: the same arrival as the happy path.
        return land(team, isCurrent)
      }
      if (recovery.outcome === 'failed') {
        diagnostics.fail(switchError)
        setError(recovery.message)
        return
      }
      // Target proof is missing/non-renewable: re-enter SSO hinted at the
      // exact target. Server authority may have ended the source session; the
      // external-auth bridge completes the callback in place.
      const reauthenticate = teamSwitchFailureMessage({
        state: 'reauthenticate',
        targetTeam: team.label,
        translate: (key, values) => t(key, values),
      })
      if (!providerId || !source.userId) {
        diagnostics.fail(new ExternalAuthLaunchError('provider-launch', 'session-required'))
        setError(reauthenticate)
        return
      }
      try {
        await startTeamSwitchReauthorization({
          attempt: diagnostics,
          providerId,
          sourceUserId: source.userId,
          isCurrent,
          targetTeam: { organizationId: team.organizationId, teamId: team.teamId },
          theme: signInTheme,
        })
        if (!isCurrent()) return
        onDone()
        return isNativeShell() ? 'route' : 'document'
      } catch (launchError) {
        if (isCurrent()) setError(launchError instanceof ExternalAuthLaunchError
          && launchError.reason === 'session-required' ? reauthenticate : teamSwitchFailureMessage({
            state: launchError instanceof ExternalAuthLaunchError && launchError.reason === 'target-unavailable'
              ? 'target-unavailable' : 'unknown', targetTeam: team.label, translate: (key, values) => t(key, values),
          }))
      }
    }
  }, [isAttemptCurrent, land, onDone, openTeamSession, reconcileSession, recoveryExchange, signInTheme, sourceMatches,
    switchContext, switchUoaTeam, t])

  const select = useCallback(async (team: Team): Promise<void> => {
    const source: TeamSelectionSource = { userId: me?.user.id, slot: readCurrentAccountSlot() }
    if (!team.account && !sourceMatches(source)) return
    const isCurrent = !team.account && (team.active || team.teamId === activeTeamId)
    if (isCurrent) {
      onDone()
      return
    }
    // A pasted debug dump cannot be re-scoped, but it can be left for one of
    // this device's own sign-ins, which is exactly what another account's row is.
    if (sessionMode === 'imported' && !team.account) {
      setError(importedSessionScopeMessage())
      return
    }
    setError(null)
    const attempt = begin(team)
    if (attempt === null) return
    let owner = source
    const isCurrentSelection = () => isAttemptCurrent(attempt) && sourceMatches(owner)
    let departure: TeamDeparture | undefined
    try {
      if (!team.account) {
        departure = await switchTeam(team, me?.auth.providerId, source, attempt)
        return
      }
      const account = { ...team.account }
      try {
        await switchAccount(account.slot)
      } catch {
        if (isCurrentSelection()) setError(t('accounts.switchFailed', { email: account.email }))
        return
      }
      owner = { userId: account.userId, slot: account.slot }
      if (!isCurrentSelection()) return
      if (account.landsHere) {
        departure = await land(team, isCurrentSelection)
        return
      }
      departure = await switchTeam(
        { ...team, account: undefined }, account.providerId, owner, attempt,
      )
    } catch {
      if (isCurrentSelection()) setError(teamSwitchFailureMessage({ state: 'unknown', targetTeam: team.label,
        translate: (key, values) => t(key, values) }))
    } finally {
      complete(attempt, departure)
    }
  }, [activeTeamId, begin, complete, isAttemptCurrent, land, me?.auth.providerId, me?.user.id,
    onDone, readCurrentAccountSlot, sessionMode, sourceMatches, switchAccount, switchTeam, t])

  return { busyTeamKey: openingTeam?.key ?? null, openingTeam, error, select, setError }
}
