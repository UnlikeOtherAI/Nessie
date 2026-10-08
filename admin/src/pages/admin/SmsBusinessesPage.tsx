import { useNavigate, useParams } from 'react-router-dom'
import { useTranslation } from 'react-i18next'
import { DataTable } from '../../components/shared/DataTable'
import { TabBar } from '../../components/primitives/TabBar'
import { useTabParam } from '../../navigation/useTabParam'
import { useSmsDirectory } from '../../facades/sms/hooks'
import { useIsOrganizationAdmin } from '../../facades/auth/hooks'
import { SmsPage, SmsQuery, SmsStatus } from '../../components/features/sms/SmsPage'
import { BusinessForm } from '../../components/features/sms/BusinessForm'
import { BusinessDocuments } from '../../components/features/sms/BusinessDocuments'

const tabs = ['details', 'documents', 'applications'] as const

export const SmsBusinessesPage = () => {
  const { t } = useTranslation('sms')
  const navigate = useNavigate()
  const directory = useSmsDirectory()
  const canManage = useIsOrganizationAdmin()
  return <SmsPage title={t('businesses')} actions={canManage ? [{
    id: 'add-business', label: t('addBusiness'), priority: 1, primary: true,
    onSelect: () => void navigate('/admin/businesses/new'),
  }] : []}>
    {canManage ? <SmsQuery query={directory}>{() => <>
      <p className="text-sm text-[color:var(--tx2)]">{t('businessesDescription')}</p>
      <DataTable layout="fixed" expandable={false} label={t('businesses')} rows={directory.data?.businesses ?? []}
        rowKey={(row) => row.id} empty={t('noBusinesses')} onRowClick={(row) => void navigate('/admin/businesses/' + row.id)}
        rowActionLabel={(row) => row.name}
        columns={[
          { key: 'name', header: t('legalBusiness'), render: (row) => <div className="font-medium"><span>{row.name}</span>
            <p className="font-normal text-xs text-[color:var(--tx2)]">{row.registration}</p>
            <p className="font-normal text-xs">{t(`countries.${row.country}`)}</p>
            {row.documents.some((doc) => doc.status === 'expired') && <p className="font-normal text-xs">
              {t('status.expired')}: {row.documents.filter((doc) => doc.status === 'expired').length}</p>}
            <p className="font-normal text-xs sm:hidden">{t('documentCount', {
              count: row.documents.filter((doc) => doc.status === 'ready').length,
            })}</p></div> },
          { key: 'documents', header: t('documents'), secondary: true, width: '7rem', render: (row) => t('documentCount', {
            count: row.documents.filter((document) => document.status === 'ready').length,
          }) },
        ]} />
    </>}</SmsQuery> : <p>{t('adminRequired')}</p>}
  </SmsPage>
}

export const SmsBusinessPage = () => {
  const { t } = useTranslation('sms')
  const { businessId } = useParams()
  const navigate = useNavigate()
  const directory = useSmsDirectory()
  const canManage = useIsOrganizationAdmin()
  const [tab, setTab] = useTabParam('tab', tabs, 'details')
  const business = directory.data?.businesses.find((row) => row.id === businessId)
  const isNew = businessId === 'new'
  return <SmsPage title={isNew ? t('addBusiness') : business?.name ?? t('business')}
    back="/admin/businesses" tabs={!isNew && <TabBar value={tab} onChange={setTab}
      ariaLabel={t('businessSections')} items={tabs.map((value) => ({ value, label: t(value) }))} />}>
    {!canManage ? <p>{t('adminRequired')}</p> : isNew ? <BusinessForm
      onSaved={(id) => void navigate('/admin/businesses/' + id)} />
      : <SmsQuery query={directory} empty={!business}>{() => business && <>
        {tab === 'details' && <BusinessForm key={business.id} business={business}
          onSaved={() => setTab('documents')} />}
        {tab === 'documents' && <BusinessDocuments business={business} />}
        {tab === 'applications' && <DataTable layout="fixed" expandable={false} label={t('applications')}
          rows={directory.data?.applications.filter((row) => row.businessId === business.id) ?? []}
          empty={t('noApplications')} rowKey={(row) => row.id} rowActionLabel={() => t('application')}
          onRowClick={(row) => void navigate('/admin/phone-numbers/applications/' + row.id)} columns={[
            { key: 'country', header: t('numberCountry'), render: (row) => <div>{t(`countries.${row.country}`)}
              <p>{t('mobileSms')}</p></div> },
            { key: 'status', header: t('statusLabel'), render: (row) => <SmsStatus status={row.status} /> },
          ]} />}
      </>}</SmsQuery>}
  </SmsPage>
}
