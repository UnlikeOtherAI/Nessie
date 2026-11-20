import { useEffect, useMemo, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import type { MeResponse, TeamInterface } from '@nessie/schemas'
import { EntryRefusal } from '../../components/primitives/EntryCard'
import { ADD_ACCOUNT_LOGIN_PATH } from '../../lib/signed-in-accounts'
import { teamsFromMe } from '../../lib/teams'
import { useOpenRoute } from '../../navigation/useOpenRoute'
import { useAuthSession } from '../../providers/AuthSessionProvider'
import { EntryHold } from '../../providers/EntryStageProvider'
import { useTeamSwitchNavigation } from '../../providers/useTeamSwitchNavigation'

export const NativeTeamEntry = ({ me, teamInterface }: { me: MeResponse; teamInterface: TeamInterface }) => {
  const { t } = useTranslation('shell')
  const { t: tAuth } = useTranslation('auth')
  const { t: tAccount } = useTranslation('accountMenu')
  const { logout, switchContext, switchUoaTeam } = useAuthSession()
  const navigate = useOpenRoute()
  const landInTeam = useTeamSwitchNavigation()
  const target = useMemo(() => teamsFromMe(me, teamInterface)[0], [me, teamInterface])
  const [failed, setFailed] = useState(false)
  const [attempt, setAttempt] = useState(0)
  const started = useRef<number | null>(null)
  useEffect(() => {
    if (!target || started.current === attempt) return
    started.current = attempt
    const { organizationId, projectId, teamId } = target
    const open = async () => {
      if (target.uoaTeam) await switchUoaTeam({ organizationId, teamId })
      else await switchContext({ organizationId, projectId, teamId })
      await landInTeam(teamId)
    }
    void open().catch(() => setFailed(true))
  }, [attempt, landInTeam, switchContext, switchUoaTeam, target])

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
