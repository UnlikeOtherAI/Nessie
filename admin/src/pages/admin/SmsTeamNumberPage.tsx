import { useParams } from 'react-router-dom'
import { useTranslation } from 'react-i18next'
import { useAuthSession } from '../../providers/AuthSessionProvider'
import { SmsPage } from '../../components/features/sms/SmsPage'
import { SelectedTeamNumber } from '../../components/features/sms/TeamNumbers'
import { SmsAvailability } from '../../components/features/sms/SmsAvailability'
import { useSmsDirectory } from '../../facades/sms/hooks'

export const SmsTeamNumberPage = () => {
  const { t } = useTranslation('sms')
  const { teamId = '', numberId = '' } = useParams()
  const { me } = useAuthSession()
  const directory = useSmsDirectory(teamId, !!teamId && me?.context.teamId === teamId)
  const number = directory.data?.numbers.find((row) => row.id === numberId)
  return <SmsPage title={t('number')} back={'/admin/teams/' + teamId + '?tab=phoneNumbers'}
    help={number?.smsCapable === false ? 'help.callsOnly' : number?.personalOwnerSubject ? 'help.personal' : 'help.team'}>
    {me?.context.teamId === teamId ? <SmsAvailability audience="team">{() =>
      <SelectedTeamNumber teamId={teamId} numberId={numberId} />}</SmsAvailability>
      : <p>{t('selectTeamFirst')}</p>}
  </SmsPage>
}
