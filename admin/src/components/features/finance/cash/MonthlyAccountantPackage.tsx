import { FinanceInput } from '../FinanceDateInput'
import { PayrollWorkingPapers } from '../payroll/WorkingPapers'
import { ArchiveDownload } from './ArchiveDownload'
import { usePayrollAccess } from '../../../../facades/finance-payroll/api'
import { CashRecoveryAttention } from './CashRecoveryAttention'
import { MonthEndEvidence } from './MonthEndEvidence'
import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import { accountantMonth, accountantPeriod, previousAccountantMonth,
  effectiveAccountantModels } from '@nessie/schemas/finance-cash-reports'
import { useSearchParams } from 'react-router-dom'
import { cashErrorKey } from '../../../../facades/finance-cash/api'
import { monthlyPackageDownload, useCashOverview,
  useMonthEndChecklist } from '../../../../facades/finance-cash-reports/api'
import { generalLedgerError, generalLedgerPath, useGeneralLedgerCloseReview } from '../../../../facades/finance-general-ledger'
import { withQueryParams } from '../../../../lib/url'
import { useOpenRoute } from '../../../../navigation/useOpenRoute'
import { Button } from '../../../primitives/Button'
import { Icon } from '../../../primitives/icons'
import { Row, RowList } from '../../../shared/RowList'
import { ScreenHeader } from '../../../shared/ScreenHeader'
import { PageBody } from '../../../shared/PageBody'
import { FormField } from '../../../shared/FormField'
import { Select } from '../../../shared/FormControls'
import { FinanceReadState } from '../FinanceReadState'
import { FinanceBusinessLine } from '../entities/FinanceBusinessLine'

export function MonthlyAccountantPackage() {
  const { t, i18n } = useTranslation('finance')
  const open = useOpenRoute()
  const [params, setParams] = useSearchParams()
  const overview = useCashOverview()
  const access = usePayrollAccess()
  const canExportPay = Boolean(access.canUse() && access.data?.canExportPapers)
  const payrollOnly = canExportPay && overview.isError && cashErrorKey(overview.error) === 'denied'
  const month = params.get('month') ?? (overview.data ? previousAccountantMonth(overview.data.through)
    : payrollOnly ? previousAccountantMonth(new Date().toISOString().slice(0, 10)) : '')
  const period = accountantMonth.safeParse(month).success ? accountantPeriod(month) : undefined
  const checklist = useMonthEndChecklist(month)
  const close = useGeneralLedgerCloseReview(period?.until)
  const canUse = checklist.canUse
  const [selected, setSelected] = useState('internal')
  const [includePay, setIncludePay] = useState(false)
  const payroll = canExportPay && includePay
  const models = effectiveAccountantModels(month)
  const model = models.find(m => m.id === selected)
  const countries = new Intl.DisplayNames([i18n.language], { type: 'region' })
  const failure = !params.get('month') && overview.isError ? overview : checklist.isError ? checklist : null
  const ledgerError = close.isError ? generalLedgerError(close.error) : undefined
  const checks = [
    { key: 'receiptsPending', loading: checklist.isLoading, value: checklist.data?.receipts, path: '/finance/live/cash/receipts' },
    { key: 'bankUnmatched', loading: checklist.isLoading, value: checklist.data?.unmatched, path: '/finance/live/cash/reconciliation?tab=unmatched' },
    { key: 'unpostedThrough', loading: close.isLoading, value: close.data?.pending,
      path: withQueryParams('/finance/live/general-ledger/sources', {
        from: close.data?.from ?? period?.since ?? '', until: period?.until ?? '',
      }) },
  ]
  return <div className="flex min-h-0 flex-1 flex-col" data-nessie-private>
    <ScreenHeader title={t('cashReports.monthEnd')} onBack={() => { void open('/finance') }} />
    <PageBody><div className="grid gap-3">
      <FinanceBusinessLine />
    <div className="flex flex-wrap items-end gap-3">
      <FormField label={t('cashReports.packageMonth')}>
        <FinanceInput type="month" value={month} onChange={e => {
          setParams({ month: e.target.value }, { replace: true })
        }} />
      </FormField>
      {!payrollOnly && (models.length > 1 || !model && selected !== 'internal') && <FormField className="finance-field" label={t('cashReports.packageCountry')}>
        <Select value={model?.id ?? ''} onChange={e => setSelected(e.target.value)}>
          {!model && <option value="" disabled>{t('cashReports.packageCountry')}</option>}
          {models.map(m => <option key={m.id} value={m.id}>{m.country ? countries.of(m.country) : t('cashReports.internalPackage')}</option>)}
        </Select>
      </FormField>}
    </div>
    {!payrollOnly && (failure
      ? <FinanceReadState error={failure.error} retry={cashErrorKey(failure.error) !== 'denied' ? failure.refetch : undefined} />
      : (!month || period && checklist.isLoading) && <FinanceReadState />)}
    {!payrollOnly && period && <RowList className="w-full max-w-2xl">{checks.map(check => {
      const label = t('cashReports.' + check.key)
      const value = check.value ?? t(check.loading ? 'common:loading' : 'cashReports.checkUnavailable')
      const interactive = check.key !== 'unpostedThrough' || Boolean(close.data)
      return <Row key={check.key} wrapTitle title={label} ariaLabel={label + ' · ' + value}
        onClick={interactive ? () => { void open(check.path) } : undefined}
        trailing={<><span className="text-sm tabular-nums text-[color:var(--tx2)]">{value}</span>
          {interactive && <Icon name="chevronRight" size="sm" />}</>} />
    })}</RowList>}
    {checklist.data?.receipts === null && <p role="status">{t('cashReports.noCashBook')}</p>}
    {!payrollOnly && period && ledgerError && <div className="grid max-w-2xl justify-items-start gap-2">
      <p role={ledgerError === 'unavailable' ? 'alert' : 'status'}>
        {t(ledgerError === 'missing' ? 'cashReports.noLedger' : 'ledger.errors.' + ledgerError)}
      </p>
      {ledgerError === 'missing' && <Button onClick={() => { void open(generalLedgerPath) }}>{t('ledger.title')}</Button>}
      {ledgerError === 'unavailable' && <Button onClick={close.refetch}>{t('cash.retry')}</Button>}
    </div>}
    {!payrollOnly && <CashRecoveryAttention />}
    {period && close.data && <Button className="justify-self-start"
      onClick={() => { void open('/finance/live/general-ledger/close') }}>{t('ledger.close')}</Button>}
    {checklist.data?.canDownload && <MonthEndEvidence key={checklist.data.teamId + month}
      month={month} canUse={canUse} />}
    {period && checklist.data?.canDownload && canExportPay && <label className="flex items-center gap-2">
      <input type="checkbox" checked={includePay} onChange={event => setIncludePay(event.target.checked)} />
      {t('cashReports.includePayroll')}
    </label>}
    {period && (checklist.data?.canDownload || canExportPay) && <p>
      {t((payroll || (canExportPay && !checklist.data?.canDownload)) ? 'cashReports.payrollIncluded' : 'cashReports.payrollSeparate')}
    </p>}
    {period && canExportPay && <PayrollWorkingPapers
      key={month} selection={{ month }} canUse={access.canUse} />}
    {checklist.data?.canDownload && <p className="max-w-2xl text-sm text-[color:var(--tx2)]">
      {t('cashReports.accountantCoverage')}
    </p>}
    {checklist.data?.canDownload && period && !models.some(m => m.country) && <p role="status">
      {t('cashReports.noCountryPackage')}
    </p>}
    {checklist.data?.canDownload && model && period && <ArchiveDownload primary
      {...monthlyPackageDownload(model, month, payroll)} label={t('cashReports.monthlyPackage')}
      canUse={() => canUse() && (!payroll || access.canUse())} />}
    </div></PageBody>
  </div>
}
