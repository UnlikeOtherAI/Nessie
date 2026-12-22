import { useParams } from 'react-router-dom'
import { useTranslation } from 'react-i18next'
import { useSmsDirectory } from '../../facades/sms/hooks'
import { useIsOrganizationAdmin } from '../../facades/auth/hooks'
import { SmsPage, SmsQuery, SmsStatus } from '../../components/features/sms/SmsPage'
import { NumberSettings } from '../../components/features/sms/NumberSettings'
import { NumberDestination } from '../../components/features/sms/NumberDestination'
import { NumberOwner } from '../../components/features/sms/NumberOwner'
import { NumberSetup } from '../../components/features/sms/NumberSetup'
import { SmsOperation } from '../../components/features/sms/SmsOperation'
import { SmsAvailability } from '../../components/features/sms/SmsAvailability'
import { useAuthSession } from '../../providers/AuthSessionProvider'

export const SmsNumberPage = () => {
  const { t } = useTranslation('sms')
  const { numberId } = useParams()
  const directory = useSmsDirectory()
  const canManage = useIsOrganizationAdmin()
  const number = directory.data?.numbers.find((row) => row.id === numberId)
  const { me } = useAuthSession()
  const teamId = me?.context.teamId
  const selectedTeam = useSmsDirectory(teamId, canManage && !!teamId && teamId === number?.teamId)
  const teamNumber = teamId && teamId === number?.teamId && selectedTeam.data?.numbers
    .find((row) => row.id === numberId && row.teamId === teamId)
  return <SmsPage title={number?.name ?? t('number')} back="/admin/phone-numbers" help={number?.smsCapable === false ? 'help.callsOnly' : 'help.numbers'}>
    {!canManage ? <p>{t('adminRequired')}</p> : <SmsAvailability audience="organisation">{() =>
      <SmsQuery query={directory} empty={!number}>{() => number && <>
      <div><SmsStatus status={number.status} /></div>
      {number.status === 'released' ? <>
        <p>{t('releasedExplanation')}</p>
        {number.operation && <SmsOperation operation={number.operation} />}
      </> : <>
        <NumberSetup key={number.id + ':' + (number.teamId ?? '')} number={number} teams={directory.data?.teams ?? []} />
        {teamNumber && <NumberOwner number={teamNumber} />}
        {teamNumber && <NumberDestination key={teamNumber.id + ':' + (teamNumber.agentId ?? '')} number={teamNumber} />}
        <NumberSettings key={number.id} number={number} />
      </>}
    </>}</SmsQuery>}</SmsAvailability>}
  </SmsPage>
}
