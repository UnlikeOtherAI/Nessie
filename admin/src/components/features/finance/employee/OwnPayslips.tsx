import { useEffect, useState, type ReactNode } from 'react'
import { useTranslation } from 'react-i18next'
import { useOpenRoute } from '../../../../navigation/useOpenRoute'
import { DataTable } from '../../../shared/DataTable'
import { PayrollIdentityConfirmation } from './PayrollIdentityConfirmation'
import { ownPayslipPath, type useOwnPayslips } from './useEmployeeFinance'

export function usePayslipExpiry(verifiedUntil?: string | null) {
  const until = Date.parse(verifiedUntil ?? '')
  const [, expire] = useState(0)
  useEffect(() => {
    if (until > Date.now()) {
      const timer = window.setTimeout(() => expire(value => value + 1), until - Date.now() + 1)
      return () => window.clearTimeout(timer)
    }
  }, [until])
  return until
}

export function OwnPayslipVerification({ query, children, requireFresh = false }: {
  query: ReturnType<typeof useOwnPayslips>; children: ReactNode; requireFresh?: boolean
}) {
  const { t } = useTranslation('finance')
  const until = usePayslipExpiry(query.data?.verifiedUntil)
  if (!query.data) return <p role="status">{t(query.isError ? 'employee.unavailable' : 'cash.loading')}</p>
  if (!requireFresh && until > Date.now()) return children
  return <PayrollIdentityConfirmation canUse={query.canUse} onVerified={query.refetch} />
}

export function OwnPayslips({ query }: { query: ReturnType<typeof useOwnPayslips> }) {
  const { t, i18n } = useTranslation('finance')
  const open = useOpenRoute()
  const date = new Intl.DateTimeFormat(i18n.language, { dateStyle: 'medium', timeZone: 'UTC' })
  const period = (row: { startOn: string; endOn: string }) =>
    date.format(new Date(row.startOn)) + ' – ' + date.format(new Date(row.endOn))
  return <OwnPayslipVerification query={query}>
    <DataTable expandable={false} stackBelowSm label={t('employee.payslips')} rows={query.data?.rows ?? []}
      rowKey={row => row.id} rowActionLabel={period}
      onRowClick={row => {
        if (query.canUse() && Date.parse(query.data?.verifiedUntil ?? '') > Date.now()) void open(ownPayslipPath(row.id))
      }} columns={[{ key: 'period', header: t('employee.period'),
        render: row => <span className="tabular-nums">{period(row)}</span> }]} />
  </OwnPayslipVerification>
}
