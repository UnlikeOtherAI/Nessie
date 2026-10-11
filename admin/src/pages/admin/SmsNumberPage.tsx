import { useParams } from 'react-router-dom'
import { useTranslation } from 'react-i18next'
import { TabBar } from '../../components/primitives/TabBar'
import { useTabParam } from '../../navigation/useTabParam'
import { useSmsDirectory } from '../../facades/sms/hooks'
import { useIsOrganizationAdmin } from '../../facades/auth/hooks'
import { SmsPage, SmsQuery, SmsStatus } from '../../components/features/sms/SmsPage'
import { MessagingSettings, NumberSettings } from '../../components/features/sms/NumberSettings'
import { NumberDestinations } from '../../components/features/sms/NumberDestinations'
import { SmsOperation } from '../../components/features/sms/SmsOperation'
import { SmsAvailability } from '../../components/features/sms/SmsAvailability'
import { useSmsConfigured } from '../../facades/sms/hooks'

const tabs = ['details', 'destinations', 'messaging'] as const

export const SmsNumberPage = () => {
  const { t } = useTranslation('sms')
  const { numberId } = useParams()
  const directory = useSmsDirectory()
  const canManage = useIsOrganizationAdmin()
  const number = directory.data?.numbers.find((row) => row.id === numberId)
  const [tab, setTab] = useTabParam('tab', tabs, 'details')
  const configured = useSmsConfigured()
  return <SmsPage title={number?.name ?? t('number')} back="/admin/phone-numbers" help="help.numbers"
    tabs={configured ? <TabBar ariaLabel={t('numberSections')} value={tab} onChange={setTab}
      items={tabs.map((value) => ({ value, label: t(value) }))} /> : undefined}>
    {!canManage ? <p>{t('adminRequired')}</p> : <SmsAvailability audience="organisation">{() =>
      <SmsQuery query={directory} empty={!number}>{() => number && <>
      <div><SmsStatus status={number.status} /></div>
      {number.status === 'released' ? <>
        <p>{t('releasedExplanation')}</p>
        {number.operation && <SmsOperation operation={number.operation} />}
      </> : <>
        {tab === 'details' && <NumberSettings key={number.id + ':' + (number.teamId ?? '')} number={number}
          teams={directory.data?.teams ?? []} />}
        {tab === 'destinations' && <NumberDestinations number={number} />}
        {tab === 'messaging' && <MessagingSettings key={number.id} number={number} />}
      </>}
    </>}</SmsQuery>}</SmsAvailability>}
  </SmsPage>
}
