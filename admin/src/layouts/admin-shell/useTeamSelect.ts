import { useOpenRoute } from '../../navigation/useOpenRoute'
import { useCallback, useState } from 'react'

import { useTranslation } from 'react-i18next'

import { importedSessionScopeMessage } from '../../lib/imported-session-policy'
import { startTeamSwitchReauthorization } from '../../lib/external-auth'
import type { Team } from '../../lib/teams'
import { isNativeShell } from '../../lib/tenant-navigation'
import { useTeamSwitchNavigation } from '../../providers/useTeamSwitchNavigation'
import { useAuthSession } from '../../providers/AuthSessionProvider'
import { useTheme } from '../../providers/ThemeProvider'
import { recoverTeamSwitchFailure } from '../../lib/team-switch-recovery'
import { teamSwitchFailureMessage } from '../../lib/team-switch-message'
import { useTeamOpening, type TeamDeparture } from './useTeamOpening'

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
  const { me, readCurrentAccountSlot, readCurrentUserId, reconcileSession,
    sessionMode, switchAccount, switchContext, switchUoaTeam } = useAuthSession()
  const landInTeam = useTeamSwitchNavigation()
  const { signInTheme } = useTheme()
  const navigate = useOpenRoute()
  const { openingTeam, begin, complete, isCurrent: isAttemptCurrent } = useTeamOpening()
  const [error, setError] = useState<string | null>(null)

  const land = useCallback(async (team: Team, attempt: number): Promise<TeamDeparture | undefined> => {
    const slot = readCurrentAccountSlot()
    const userId = readCurrentUserId()
    const isCurrent = () => isAttemptCurrent(attempt)
      && readCurrentAccountSlot() === slot && readCurrentUserId() === userId
    if (!isCurrent()) return
    // On a deployment that routes tenants by hostname the address bar has to
    // follow the switch, otherwise somebody lands in a different team while
    // the URL still names the old one and copying that link sends a colleague
    // to the wrong place. A local session has no tenant address to follow and
    // cannot be on a tenant host, so it simply routes.
    if (team.uoaTeam) {
      const departure = await landInTeam(team.teamId, undefined, isCurrent)
      if (!departure || !isCurrent()) return
      onDone()
      return departure
    }
    void navigate('/channels', { replace: true })
    onDone()
    return 'route'
  }, [isAttemptCurrent, landInTeam, navigate, onDone, readCurrentAccountSlot, readCurrentUserId])

  const switchTeam = useCallback(async (
    team: Team, providerId: string | undefined, sourceUserId: string | undefined, attempt: number,
  ): Promise<TeamDeparture | undefined> => {
    if (!isAttemptCurrent(attempt)) return
    const sourceSlot = readCurrentAccountSlot()
    try {
      if (team.uoaTeam) {
        await switchUoaTeam({ organizationId: team.organizationId, teamId: team.teamId })
      } else {
        await switchContext({
          organizationId: team.organizationId,
          projectId: team.projectId,
          teamId: team.teamId,
        })
      }
      if (!isAttemptCurrent(attempt)) return
      return await land(team, attempt)
    } catch (switchError) {
      if (!isAttemptCurrent(attempt)) return
      const recovery = await recoverTeamSwitchFailure({
        currentTeam: null,
        error: switchError,
        reconcileSession,
        targetTeam: team,
        translate: (key, values) => t(key, values),
      })
      if (!isAttemptCurrent(attempt)) return
      if (recovery.outcome === 'switched') {
        // The switch had in fact landed: the same arrival as the happy path.
        return land(team, attempt)
      }
      if (recovery.outcome === 'failed') {
        setError(recovery.message)
        return
      }
      // Target proof is missing/non-renewable: re-enter SSO hinted at the
      // exact target. The current session is untouched; the always-mounted
      // external-auth bridge completes the callback in place.
      const reauthenticate = teamSwitchFailureMessage({
        state: 'reauthenticate',
        targetTeam: team.label,
        translate: (key, values) => t(key, values),
      })
      if (!providerId || !sourceUserId) {
        setError(reauthenticate)
        return
      }
      try {
        const isCurrent = () => isAttemptCurrent(attempt)
          && readCurrentAccountSlot() === sourceSlot && readCurrentUserId() === sourceUserId
        await startTeamSwitchReauthorization({
          providerId,
          sourceUserId,
          isCurrent,
          targetTeam: { organizationId: team.organizationId, teamId: team.teamId },
          theme: signInTheme,
        })
        if (!isCurrent()) return
        onDone()
        return isNativeShell() ? 'route' : 'document'
      } catch {
        if (isAttemptCurrent(attempt)) setError(reauthenticate)
      }
    }
  }, [isAttemptCurrent, land, onDone, readCurrentAccountSlot, readCurrentUserId, reconcileSession,
    signInTheme, switchContext, switchUoaTeam, t])

  const select = useCallback(async (team: Team): Promise<void> => {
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
    let departure: TeamDeparture | undefined
    try {
      if (!team.account) {
        departure = await switchTeam(team, me?.auth.providerId, me?.user.id, attempt)
        return
      }
      try {
        await switchAccount(team.account.slot)
      } catch {
        if (isAttemptCurrent(attempt)) setError(t('accounts.switchFailed', { email: team.account.email }))
        return
      }
      if (!isAttemptCurrent(attempt)) return
      if (team.account.landsHere) {
        departure = await land(team, attempt)
        return
      }
      departure = await switchTeam(
        { ...team, account: undefined }, team.account.providerId, team.account.userId, attempt,
      )
    } catch {
      if (isAttemptCurrent(attempt)) setError(teamSwitchFailureMessage({ state: 'unknown', targetTeam: team.label,
        translate: (key, values) => t(key, values) }))
    } finally {
      complete(attempt, departure)
    }
  }, [activeTeamId, begin, complete, isAttemptCurrent, land, me?.auth.providerId, me?.user.id,
    onDone, sessionMode, switchAccount, switchTeam, t])

  return { busyTeamKey: openingTeam?.key ?? null, openingTeam, error, select, setError }
}
