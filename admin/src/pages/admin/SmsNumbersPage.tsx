import { useNumbersHome } from '../../components/features/sms/useNumbersHome'
import { smsCountryName, smsNumberListed } from '../../facades/sms/display'

import { DataTable } from '../../components/shared/DataTable'
import { TabBar } from '../../components/primitives/TabBar'
import { SmsPage, SmsQuery, SmsStatus } from '../../components/features/sms/SmsPage'
import { SmsAvailability } from '../../components/features/sms/SmsAvailability'
import { NumberScopePill } from '../../components/features/sms/NumberScopePill'
import { ApplicationRowMenu } from '../../components/features/sms/ApplicationCancellation'
import { TeamCallUsage } from '../../components/features/voice/TeamCallUsage'

export const SmsNumbersPage = () => {
  const { t, i18n, navigate, tabs, tab, setTab, canManage, configured, directory } = useNumbersHome()
  return <SmsPage title={t('phoneNumbers')} help="help.numbers" actions={canManage && configured ? [{
    id: 'add-number', label: t('addNumber'), priority: 1, primary: true,
    onSelect: () => void navigate('/admin/phone-numbers/new'),
  }] : []} tabs={configured === false ? undefined : <TabBar ariaLabel={t('numberSections')}
    items={tabs.map((value) => ({ value, label: t(value) }))} value={tab} onChange={setTab} />}>
    {!canManage ? <p>{t('adminRequired')}</p> : <SmsAvailability audience="organisation">{() =>
      tab === 'calls' ? <TeamCallUsage /> : <SmsQuery query={directory}>{() => tab === 'numbers'
      ? <DataTable label={t('phoneNumbers')} layout="fixed" expandable={false} rowKey={(row) => row.id}
        rows={directory.data?.numbers.filter(smsNumberListed) ?? []} empty={t('noNumbers')}
        rowActionLabel={(row) => row.name}
        onRowClick={(row) => void navigate('/admin/phone-numbers/' + row.id)} columns={[
          { key: 'number', header: t('number'), render: (row) => <div className="font-medium"><span>{row.name}</span>
            <div className="mt-1"><NumberScopePill number={row} /></div>
            <p className="font-normal text-xs text-[color:var(--tx2)]">{row.name !== row.number ? row.number + ' · ' : ''}
              {smsCountryName(row.country, i18n.resolvedLanguage)}</p>
            <p className="font-normal text-xs">{row.businessName}</p>
            <div className="grid gap-2 sm:hidden"><p className="font-normal">{t('team')}: {row.teamName ?? t('unassigned')}</p>
              <div><SmsStatus status={row.status} /></div></div></div> },
          { key: 'team', header: t('team'), secondary: true, width: '9rem', render: (row) => <div className="grid gap-2">
            {row.teamName ?? t('unassigned')}<div><SmsStatus status={row.status} /></div></div> },
        ]} />
      : <DataTable label={t('applications')} layout="fixed" expandable={false} rowKey={(row) => row.id}
        rows={directory.data?.applications ?? []} empty={t('noApplications')}
        rowActionLabel={() => t('application')}
        onRowClick={(row) => void navigate('/admin/phone-numbers/applications/' + row.id)} columns={[
          { key: 'country', header: t('numberCountry'), render: (row) => <div>{smsCountryName(row.country, i18n.resolvedLanguage)} · {t(`rentalType.${row.numberType}`)}
            <p className="text-xs">{directory.data?.businesses.find((business) => business.id === row.businessId)?.name
              || t('businessDetailsNeeded')}</p></div> },
          { key: 'status', header: t('statusLabel'), render: (row) => <SmsStatus status={row.status} /> },
          { key: 'actions', header: t('applicationActions'), headerSrOnly: true, compact: true, width: '3rem',
            render: (row) => <ApplicationRowMenu application={row} /> },
        ]} />}</SmsQuery>}</SmsAvailability>}
  </SmsPage>
}
