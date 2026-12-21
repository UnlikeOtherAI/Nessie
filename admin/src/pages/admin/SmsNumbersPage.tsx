import { useOpenRoute } from '../../navigation/useOpenRoute'
import { smsCountryName, smsNumberListed } from '../../facades/sms/display'

import { useTranslation } from 'react-i18next'
import { DataTable } from '../../components/shared/DataTable'
import { TabBar } from '../../components/primitives/TabBar'
import { useTabParam } from '../../navigation/useTabParam'
import { useSmsDirectory, useSmsStatus } from '../../facades/sms/hooks'
import { useIsOrganizationAdmin } from '../../facades/auth/hooks'
import { SmsPage, SmsQuery, SmsStatus } from '../../components/features/sms/SmsPage'
import { SmsAvailability } from '../../components/features/sms/SmsAvailability'
import { NumberScopePill } from '../../components/features/sms/NumberScopePill'
import { ApplicationRowMenu } from '../../components/features/sms/ApplicationCancellation'
import { TeamCallUsage } from '../../components/features/voice/TeamCallUsage'
import { useEffect } from 'react'
import { useConsumedIntents } from '../../navigation/intent'
import { parseUoaRecurringAddonReturn, UOA_BILLING_CHECKOUT_RETURN_PARAMETER } from '../../facades/billing/checkout-return'
import { smsHeldPaymentPath } from '../../facades/sms/payment-return'

const tabs = ['numbers', 'applications', 'calls'] as const
const checkoutIntent = [UOA_BILLING_CHECKOUT_RETURN_PARAMETER] as const

export const SmsNumbersPage = () => {
  const { t, i18n } = useTranslation('sms')
  const navigate = useOpenRoute()
  const status = useSmsStatus()
  const [tab, setTab] = useTabParam('tab', tabs, 'numbers')
  const canManage = useIsOrganizationAdmin()
  const configured = status.data?.configured
  // Back from a number's subscription checkout, paid or not: continue its payment where it was left.
  const checkoutReturn = useConsumedIntents(checkoutIntent)
  const returned = parseUoaRecurringAddonReturn(checkoutReturn.values.uoa_billing) !== null
  // Monthly usage has its own manager check. It does not need the provider's
  // inventory, except when we must resume a subscription checkout.
  const directory = useSmsDirectory(undefined, tab !== 'calls' || returned)
  const numbers = directory.data?.numbers
  useEffect(() => {
    // After the intent's own strip of the address has committed, so it cannot replace this move.
    if (!returned || !numbers || checkoutReturn.pending) return
    const path = smsHeldPaymentPath(numbers)
    if (path) void navigate(path, { replace: true })
    // Once per return: the serial marks the arrival, and the directory is read only to find its payment.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [checkoutReturn.serial, checkoutReturn.pending, returned, Boolean(numbers)])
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
