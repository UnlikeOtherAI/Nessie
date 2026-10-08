import { useParams } from 'react-router-dom'
import { useTranslation } from 'react-i18next'
import { useAuthSession } from '../../providers/AuthSessionProvider'
import { SmsPage } from '../../components/features/sms/SmsPage'
import { SelectedTeamNumber } from '../../components/features/sms/TeamNumbers'

export const SmsTeamNumberPage = () => {
  const { t } = useTranslation('sms')
  const { teamId = '', numberId = '' } = useParams()
  const { me } = useAuthSession()
  return <SmsPage title={t('teamNumber')} back={'/admin/teams/' + teamId + '?tab=phoneNumbers'} help="help.team">
    {me?.context.teamId === teamId ? <SelectedTeamNumber teamId={teamId} numberId={numberId} />
      : <p>{t('selectTeamFirst')}</p>}
  </SmsPage>
}
