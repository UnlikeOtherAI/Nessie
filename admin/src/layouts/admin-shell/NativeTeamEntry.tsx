import { useEffect, useMemo, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import type { MeResponse, TeamInterface } from '@nessie/schemas'
import { EntryRefusal } from '../../components/primitives/EntryCard'
import { startTeamSwitchReauthorization } from '../../lib/external-auth'
import { NATIVE_EXTERNAL_AUTH_EVENT } from '../../lib/native-external-auth'
import { ADD_ACCOUNT_LOGIN_PATH } from '../../lib/signed-in-accounts'
import { classifyTeamSwitchFailure } from '../../lib/team-switch-recovery'
import { teamsFromMe } from '../../lib/teams'
import { useOpenRoute } from '../../navigation/useOpenRoute'
import { useAuthSession } from '../../providers/AuthSessionProvider'
import { EntryHold } from '../../providers/EntryStageProvider'
import { useTheme } from '../../providers/ThemeProvider'
import { useTeamSwitchNavigation } from '../../providers/useTeamSwitchNavigation'

export const NativeTeamEntry = ({ me, teamInterface }: { me: MeResponse; teamInterface: TeamInterface }) => {
  const { t } = useTranslation('shell')
  const { t: tAuth } = useTranslation('auth')
  const { t: tAccount } = useTranslation('accountMenu')
  const { logout, readCurrentAccountSlot, readCurrentUserId, switchContext, switchUoaTeam } = useAuthSession()
  const { signInTheme } = useTheme()
  const navigate = useOpenRoute()
  const landInTeam = useTeamSwitchNavigation()
  const target = useMemo(() => teamsFromMe(me, teamInterface)[0], [me, teamInterface])
  const [failed, setFailed] = useState(false)
  const [attempt, setAttempt] = useState(0)
  const started = useRef<number | null>(null)
  const reauthorizing = useRef(false)
  useEffect(() => {
    const onTerminalAuth = (event: Event): void => {
      const detail = (event as CustomEvent<{ type?: unknown }>).detail
      if (!reauthorizing.current) return
      if (detail?.type === 'cancelled' || detail?.type === 'failed') {
        reauthorizing.current = false
        setFailed(true)
      }
    }
    window.addEventListener(NATIVE_EXTERNAL_AUTH_EVENT, onTerminalAuth)
    return () => window.removeEventListener(NATIVE_EXTERNAL_AUTH_EVENT, onTerminalAuth)
  }, [])
  useEffect(() => {
    if (!target || started.current === attempt) return
    started.current = attempt
    reauthorizing.current = false
    const { organizationId, projectId, teamId } = target
    const sourceSlot = readCurrentAccountSlot()
    const isCurrent = () => readCurrentUserId() === me.user.id && readCurrentAccountSlot() === sourceSlot
    const open = async () => {
      if (target.uoaTeam) await switchUoaTeam({ organizationId, teamId })
      else await switchContext({ organizationId, projectId, teamId })
      await landInTeam(teamId)
    }
    void open().catch(async (error) => {
      if (!isCurrent()) return
      if (target.uoaTeam && me.auth.providerId && classifyTeamSwitchFailure(error) === 'reauthorize') {
        reauthorizing.current = true
        try {
          await startTeamSwitchReauthorization({
            isCurrent,
            providerId: me.auth.providerId,
            sourceUserId: me.user.id,
            targetTeam: { organizationId, teamId },
            theme: signInTheme,
          })
          return
        } catch {
          reauthorizing.current = false
          // Fall through to the recovery card if launching sign-in fails.
        }
      }
      if (isCurrent()) setFailed(true)
    })
  }, [attempt, landInTeam, me.auth.providerId, me.user.id, readCurrentAccountSlot, readCurrentUserId,
    signInTheme, switchContext, switchUoaTeam, target])

  if (target && !failed) return <EntryHold identity={{ name: target.label, imageUrl: target.avatarImageUrl ?? null }} />
  return (
    <EntryRefusal message={t('teamSwitch.unavailable')}>
      {target ? <button className="admin-button admin-button-primary"
        onClick={() => { setFailed(false); setAttempt((value) => value + 1) }} type="button">
        {tAuth('entry.tryAgain')}
      </button> : <button className="admin-button admin-button-primary"
        onClick={() => void navigate(ADD_ACCOUNT_LOGIN_PATH, { replace: true })} type="button">
        {tAuth('login.signIn')}
      </button>}
      <button className="admin-button" type="button"
        onClick={() => void logout().then((outcome) => navigate(outcome === 'switched' ? '/' : '/login', { replace: true }))}>
        {tAccount('overhaul.signOut')}
      </button>
    </EntryRefusal>
  )
}
