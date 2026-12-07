import { FinanceInput } from '../FinanceDateInput'
import { PayrollWorkingPapers } from '../payroll/WorkingPapers'
import { archiveErrorKey } from '../../../../facades/finance-cash-reports/package-download'
import { usePayrollAccess } from '../../../../facades/finance-payroll/api'
import { CashRecoveryAttention } from './CashRecoveryAttention'
import { MonthEndEvidence } from './MonthEndEvidence'
import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import { accountantMonth, accountantPeriod, previousAccountantMonth,
  effectiveAccountantModels } from '@nessie/schemas/finance-cash-reports'
import { useSearchParams } from 'react-router-dom'
import { cashErrorKey } from '../../../../facades/finance-cash/api'
import { downloadMonthlyPackage, useCashOverview, useMonthEndChecklist } from '../../../../facades/finance-cash-reports/api'
import { generalLedgerError, generalLedgerPath, useGeneralLedgerCloseReview } from '../../../../facades/finance-general-ledger'
import { useOptionalAuthSession } from '../../../../providers/AuthSessionProvider'
import { useOpenRoute } from '../../../../navigation/useOpenRoute'
import { Icon } from '../../../primitives/icons'
import { Row, RowList } from '../../../shared/RowList'
import { ScreenHeader } from '../../../shared/ScreenHeader'
import { PageBody } from '../../../shared/PageBody'
import { FormField } from '../../../shared/FormField'
import { Select } from '../../../shared/FormControls'

export function MonthlyAccountantPackage() {
  const { t, i18n } = useTranslation('finance')
  const open = useOpenRoute()
  const readToken = useOptionalAuthSession()?.readCurrentToken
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
  const [busy, setBusy] = useState(false)
  const [split, setSplit] = useState(false)
  const [error, setError] = useState('')
  const [includePay, setIncludePay] = useState(false)
  const payroll = canExportPay && includePay
  const models = effectiveAccountantModels(month)
  const model = models.find(m => m.id === selected)
  const countries = new Intl.DisplayNames([i18n.language], { type: 'region' })
  const save = async () => {
    if (!model || !checklist.data?.canDownload || !canUse() || busy) return
    setBusy(true)
    setSplit(false)
    setError('')
    try { await downloadMonthlyPackage(model, month, readToken?.() ?? null,
      () => canUse() && (!payroll || access.canUse()), () => setSplit(true), payroll) }
    catch (cause) { setError(archiveErrorKey(cause)) }
    finally { setBusy(false) }
  }
  const failure = !params.get('month') && overview.isError ? overview : checklist.isError ? checklist : null
  const ledgerError = close.isError ? generalLedgerError(close.error) : undefined
  const checks = [
    { key: 'receiptsPending', loading: checklist.isLoading, value: checklist.data?.receipts, path: '/finance/live/cash/receipts' },
    { key: 'bankUnmatched', loading: checklist.isLoading, value: checklist.data?.unmatched, path: '/finance/live/cash/reconciliation?tab=unmatched' },
    { key: 'unpostedThrough', loading: close.isLoading, value: close.data?.pending, path: '/finance/live/general-ledger/sources?' +
      new URLSearchParams({ from: close.data?.from ?? period?.since ?? '', until: period?.until ?? '' }) },
  ]
  return <div className="flex min-h-0 flex-1 flex-col" data-nessie-private>
    <ScreenHeader title={t('cashReports.monthEnd')} onBack={() => { void open('/finance') }} />
    <PageBody><div className="grid gap-3">
    <div className="flex flex-wrap items-end gap-3">
      <FormField label={t('cashReports.packageMonth')}>
        <FinanceInput type="month" value={month} disabled={busy} onChange={e => {
          setParams({ month: e.target.value }, { replace: true })
          setSplit(false)
          setError('')
        }} />
      </FormField>
      {!payrollOnly && (models.length > 1 || !model && selected !== 'internal') && <FormField className="finance-field" label={t('cashReports.packageCountry')}>
        <Select value={model?.id ?? ''} disabled={busy} onChange={e => setSelected(e.target.value)}>
          {!model && <option value="" disabled>{t('cashReports.packageCountry')}</option>}
          {models.map(m => <option key={m.id} value={m.id}>{m.country ? countries.of(m.country) : t('cashReports.internalPackage')}</option>)}
        </Select>
      </FormField>}
    </div>
    {!payrollOnly && (failure ? <div><p role="alert">{t('cash.' + cashErrorKey(failure.error))}</p>
      {cashErrorKey(failure.error) !== 'denied' && <button className="admin-button admin-button-secondary" type="button"
        onClick={failure.refetch}>{t('cash.retry')}</button>}</div>
      : (!month || period && checklist.isLoading) && <p role="status">{t('cash.loading')}</p>)}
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
      {ledgerError === 'missing' && <button type="button" className="admin-button admin-button-secondary"
        onClick={() => { void open(generalLedgerPath) }}>{t('ledger.title')}</button>}
      {ledgerError === 'unavailable' && <button type="button" className="admin-button admin-button-secondary"
        onClick={close.refetch}>{t('cash.retry')}</button>}
    </div>}
    {!payrollOnly && <CashRecoveryAttention />}
    {period && close.data && <button className="admin-button admin-button-secondary justify-self-start" type="button"
      onClick={() => { void open('/finance/live/general-ledger/close') }}>{t('ledger.close')}</button>}
    {checklist.data?.canDownload && <MonthEndEvidence key={checklist.data.teamId + month}
      month={month} canUse={canUse} />}
    {period && checklist.data?.canDownload && canExportPay && <label className="flex items-center gap-2">
      <input type="checkbox" checked={includePay} disabled={busy} onChange={event => setIncludePay(event.target.checked)} />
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
    {checklist.data?.canDownload && <button className="admin-button admin-button-primary justify-self-start" type="button"
        disabled={busy || !model} onClick={() => { void save() }}>{t('cashReports.monthlyPackage')}</button>}
    {split && <p role="status">{t('cashReports.packageVolumes')}</p>}
    {error && <p role="alert">{t(error)}</p>}
    </div></PageBody>
  </div>
}
