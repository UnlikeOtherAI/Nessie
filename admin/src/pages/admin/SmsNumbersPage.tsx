import { useNavigate } from 'react-router-dom'
import { useTranslation } from 'react-i18next'
import { DataTable } from '../../components/shared/DataTable'
import { TabBar } from '../../components/primitives/TabBar'
import { useTabParam } from '../../navigation/useTabParam'
import { useSmsDirectory } from '../../facades/sms/hooks'
import { useIsOrganizationAdmin } from '../../facades/auth/hooks'
import { SmsPage, SmsQuery, SmsStatus } from '../../components/features/sms/SmsPage'

const tabs = ['numbers', 'applications'] as const

export const SmsNumbersPage = () => {
  const { t } = useTranslation('sms')
  const navigate = useNavigate()
  const directory = useSmsDirectory()
  const [tab, setTab] = useTabParam('tab', tabs, 'numbers')
  const canManage = useIsOrganizationAdmin()
  return <SmsPage title={t('phoneNumbers')} help="help.numbers" actions={canManage ? [{
    id: 'add-number', label: t('addNumber'), priority: 1, primary: true,
    onSelect: () => void navigate('/admin/phone-numbers/new'),
  }] : []} tabs={<TabBar ariaLabel={t('numberSections')} items={tabs.map((value) => ({ value, label: t(value) }))}
    value={tab} onChange={setTab} />}>
    {!canManage ? <p>{t('adminRequired')}</p> : <SmsQuery query={directory}>{() => tab === 'numbers'
      ? <DataTable label={t('phoneNumbers')} expandable={false} rowKey={(row) => row.id}
        rows={directory.data?.numbers.filter((row) => row.status !== 'released') ?? []} empty={t('noNumbers')}
        onRowClick={(row) => void navigate('/admin/phone-numbers/' + row.id)} columns={[
          { key: 'number', header: t('number'), render: (row) => <div className="font-medium"><span>{row.name}</span>
            <p className="font-normal text-xs text-[color:var(--tx2)]">{row.number} · {t(`countries.${row.country}`)}</p></div> },
          { key: 'business', header: t('business'), render: (row) => row.businessName },
          { key: 'team', header: t('team'), render: (row) => row.teamName ?? t('unassigned') },
          { key: 'status', header: t('statusLabel'), render: (row) => <SmsStatus status={row.status} /> },
        ]} />
      : <DataTable label={t('applications')} expandable={false} rowKey={(row) => row.id}
        rows={directory.data?.applications ?? []} empty={t('noApplications')}
        onRowClick={(row) => void navigate('/admin/phone-numbers/applications/' + row.id)} columns={[
          { key: 'country', header: t('numberCountry'), render: (row) => <div>{t(`countries.${row.country}`)}
            <p className="text-xs text-[color:var(--tx2)]">{t('mobileSms')}</p></div> },
          { key: 'business', header: t('business'), render: (row) =>
            directory.data?.businesses.find((business) => business.id === row.businessId)?.name },
          { key: 'status', header: t('statusLabel'), render: (row) => <SmsStatus status={row.status} /> },
        ]} />}</SmsQuery>}
  </SmsPage>
}
