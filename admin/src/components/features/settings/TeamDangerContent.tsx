import { useTranslation } from 'react-i18next'
import { TeamDangerSection } from './TeamDangerSection'
import { Notice } from '../../primitives/Notice'
import { useTeamDanger } from './useTeamDanger'

/** The selected UOA team's archive flow, hosted by Advanced's Danger tab. */
export const TeamDangerContent = () => {
  const { t } = useTranslation('settings')
  const action = useTeamDanger()
  if (!action) return <Notice tone="danger">{t('danger.unavailable')}</Notice>
  return <TeamDangerSection {...action} />
}
