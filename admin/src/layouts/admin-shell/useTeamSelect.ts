import { useOpenRoute } from '../../navigation/useOpenRoute'
import { useCallback, useState } from 'react'

import { useTranslation } from 'react-i18next'

import { importedSessionScopeMessage } from '../../lib/imported-session-policy'
import { startTeamSwitchReauthorization } from '../../lib/external-auth'
import { teamKey, type Team } from '../../lib/teams'
import { useTeamSwitchNavigation } from '../../providers/useTeamSwitchNavigation'
import { useAuthSession } from '../../providers/AuthSessionProvider'
import { useTheme } from '../../providers/ThemeProvider'
import { recoverTeamSwitchFailure } from '../../lib/team-switch-recovery'
import { teamSwitchFailureMessage } from '../../lib/team-switch-message'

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
  const [busyTeamKey, setBusyTeamKey] = useState<string | null>(null)
  const [error, setError] = useState<string | null>(null)

  const land = useCallback(async (team: Team): Promise<void> => {
    // On a deployment that routes tenants by hostname the address bar has to
    // follow the switch, otherwise somebody lands in a different team while
    // the URL still names the old one and copying that link sends a colleague
    // to the wrong place. A local session has no tenant address to follow and
    // cannot be on a tenant host, so it simply routes.
    if (team.uoaTeam) {
      await landInTeam(team.teamId)
      return
    }
    void navigate('/channels', { replace: true })
  }, [landInTeam, navigate])

  const switchTeam = useCallback(async (
    team: Team, providerId: string | undefined, sourceUserId: string | undefined,
  ) => {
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
      onDone()
      await land(team)
    } catch (switchError) {
      const recovery = await recoverTeamSwitchFailure({
        currentTeam: null,
        error: switchError,
        reconcileSession,
        targetTeam: team,
        translate: (key, values) => t(key, values),
      })
      if (recovery.outcome === 'switched') {
        // The switch had in fact landed: the same arrival as the happy path.
        onDone()
        await land(team)
        return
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
        await startTeamSwitchReauthorization({
          providerId,
          sourceUserId,
          isCurrent: () => readCurrentAccountSlot() === sourceSlot && readCurrentUserId() === sourceUserId,
          targetTeam: { organizationId: team.organizationId, teamId: team.teamId },
          theme: signInTheme,
        })
        onDone()
      } catch {
        setError(reauthenticate)
      }
    }
  }, [land, onDone, readCurrentAccountSlot, readCurrentUserId, reconcileSession,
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
    setBusyTeamKey(teamKey(team))
    try {
      if (!team.account) {
        await switchTeam(team, me?.auth.providerId, me?.user.id)
        return
      }
      try {
        await switchAccount(team.account.slot)
      } catch {
        setError(t('accounts.switchFailed', { email: team.account.email }))
        return
      }
      if (team.account.landsHere) {
        onDone()
        await land(team)
        return
      }
      await switchTeam({ ...team, account: undefined }, team.account.providerId, team.account.userId)
    } finally {
      setBusyTeamKey(null)
    }
  }, [activeTeamId, land, me?.auth.providerId, me?.user.id, onDone, sessionMode, switchAccount, switchTeam, t])

  return { busyTeamKey, error, select, setError }
}
