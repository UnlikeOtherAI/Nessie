import { useTranslation } from 'react-i18next'
import { TeamDangerSection } from './TeamDangerSection'
import { Notice } from '../../primitives/Notice'
import { useAuthSession } from '../../../providers/AuthSessionProvider'
import { useApiClient } from '../../../providers/ApiClientProvider'
import { storePendingTeamArchive } from '../../../lib/team-archive'
import { useOpenRoute } from '../../../navigation/useOpenRoute'
import { useTeamArchiveAccess } from '../../../facades/auth/team-archive'

/** The selected UOA team's archive flow, hosted by Advanced's Danger tab. */
export const TeamDangerContent = () => {
  const { t } = useTranslation('settings')
  const { me } = useAuthSession()
  const api = useApiClient()
  const access = useTeamArchiveAccess()
  const open = useOpenRoute()
  const team = me?.uoaTeams?.find(entry => entry.active)
  const teamId = me?.context.teamId
  if (!access.isSuccess || access.data?.canArchive !== true || !me || !teamId || !team) {
    return <Notice tone="danger">{t('danger.unavailable')}</Notice>
  }
  return <TeamDangerSection teamId={teamId} teamName={team.label}
    onArchive={async requestId => {
      const prepared = await api.post<{ ticket: string }>(
        `/api/v1/identity/teams/${encodeURIComponent(teamId)}/archive/prepare`, { requestId },
      )
      storePendingTeamArchive({ ticket: prepared.ticket, teamId, teamName: team.label,
        userId: me.user.id })
      // Leave the authenticated shell before UOA retires its source session.
      await open('/team-archived', { replace: true })
    }} />
}
