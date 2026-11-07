import { useTranslation } from 'react-i18next'
import { SettingsPanel } from '../../components/shared/SettingsPanel'
import { TeamDangerSection } from '../../components/features/settings/TeamDangerSection'
import { Notice } from '../../components/primitives/Notice'
import { useAuthSession } from '../../providers/AuthSessionProvider'
import { useApiClient } from '../../providers/ApiClientProvider'
import { storePendingTeamArchive } from '../../lib/team-archive'
import { useOpenRoute } from '../../navigation/useOpenRoute'

export const TeamDangerPage = () => {
  const { t } = useTranslation('settings')
  const { me } = useAuthSession()
  const api = useApiClient()
  const open = useOpenRoute()
  const team = me?.uoaTeams?.find(entry => entry.active)
  const teamId = me?.context.teamId
  const allowed = me?.auth.providerType === 'uoa' && me.user.roleIds.some(role => role === 'owner' || role === 'admin')
  return <SettingsPanel title={t('danger.title')}>
    {allowed && teamId && team ? <TeamDangerSection teamId={teamId} teamName={team.label}
      onArchive={async requestId => {
      const prepared = await api.post<{ ticket: string }>(
        `/api/teams/${encodeURIComponent(teamId)}/archive/prepare`, { requestId },
      )
      storePendingTeamArchive({ ticket: prepared.ticket, teamId, teamName: team.label,
        userId: me.user.id })
      // Leave the authenticated shell before UOA retires its source session.
      await open('/team-archived', { replace: true })
    }} /> : <Notice tone="danger">{t('danger.unavailable')}</Notice>}
  </SettingsPanel>
}
