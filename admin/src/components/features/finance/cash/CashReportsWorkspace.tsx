import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import {
  FinanceCashReportQuerySchema, FinanceReportPeriodSchema,
  type FinanceCashReport, type FinanceReportPeriod,
} from '@nessie/schemas/finance-cash-reports'
import { FINANCE_CASH_PAGE_SIZE } from '@nessie/schemas/finance-cash'
import { cashPagePath } from '../../../../facades/finance-cash/presentation'
import { downloadCashReport, freezeCashReport, useCashOverview, useCashReport } from '../../../../facades/finance-cash-reports/api'
import {
  cashBalancesModel, cashReportCurrencyOptions, cashReportFormModel, cashReportModel, reportFlows,
} from '../../../../facades/finance-cash-reports/model'
import { useSearchParamPatch } from '../../../../hooks/useUrlParams'
import { financeSettingsPath } from '../../../../navigation/finance-settings-paths'
import { useOpenRoute } from '../../../../navigation/useOpenRoute'
import { useTabParam } from '../../../../navigation/useTabParam'
import { useApiClient } from '../../../../providers/ApiClientProvider'
import { useOptionalAuthSession } from '../../../../providers/AuthSessionProvider'
import { Select } from '../../../shared/FormControls'
import { FormField } from '../../../shared/FormField'
import { FinanceDataTable } from '../FinanceDataTable'
import { FinanceFilterHeader } from '../FinanceFilterHeader'
import { FinancePagedFooter } from '../FinanceInventoryScreen'
import { FinanceListLayout } from '../FinanceListLayout'
import { FinanceReadState } from '../FinanceReadState'
import { FinanceViewTabs } from '../FinanceViewTabs'
import { CashFacts } from './CashFacts'
import { LedgerReportFilters, LedgerStatementsWorkspace } from './LedgerStatementsWorkspace'
import { ReportingForm } from './ReportingForm'
import { useFinanceBookScope } from '../../../../facades/finance-entities/book-scope'

const secondary = 'admin-button admin-button-secondary admin-button-wrap min-h-11'
const reportViews = ['cash', 'accounting'] as const
const filterParams = ['since', 'until', 'currency', 'sourceCurrency', 'flow', 'page', 'from', 'bookId',
  'throughSequence', 'statement', 'account', 'mode', 'activityPage']

function CashBalances({ balances, through }: { balances: FinanceCashReport['balances']; through: string }) {
  const { t, i18n } = useTranslation('finance')
  const model = cashBalancesModel(balances, through, i18n.language, t)
  return <section className="grid gap-2">
    <h2 className="text-base font-semibold">{model.title}</h2>
    <p className="text-sm text-[color:var(--tx2)]">{t('cashReports.balanceDate', { date: model.asOf })}</p>
    {balances.length ? <CashFacts model={model} /> : <p>{t('cashReports.noAccounts')}</p>}
  </section>
}

export function CashOverview() {
  const { t } = useTranslation('finance')
  const query = useCashOverview()
  const open = useOpenRoute()
  if (!query.data) return null
  return <div className="grid gap-2" data-nessie-private>
    <CashBalances balances={query.data.balances} through={query.data.through} />
    <button className={secondary + ' justify-self-start'} type="button"
      onClick={() => { if (query.canUse()) void open(cashPagePath('reports')) }}>{t('menu.reports')}</button>
  </div>
}

type ReportQuery = ReturnType<typeof FinanceCashReportQuerySchema.parse>
function CashReportResults({ period, selection, onFilter }: {
  period: FinanceReportPeriod; selection: ReportQuery; onFilter: (key: string, value: string) => void
}) {
  const { t, i18n } = useTranslation('finance')
  const api = useApiClient()
  const readToken = useOptionalAuthSession()?.readCurrentToken
  const open = useOpenRoute()
  const query = useCashReport(period, selection.page, {
    ...(selection.flow && { flow: selection.flow }),
    ...(selection.sourceCurrency && { sourceCurrency: selection.sourceCurrency }),
  })
  const { entityId } = useFinanceBookScope()
  const [busy, setBusy] = useState(false)
  const [status, setStatus] = useState('')
  const report = query.data
  if (query.isError || !report) return <FinanceReadState
    error={query.isError ? query.error : undefined} retry={query.isError ? query.refetch : undefined} minHeight
  />
  const model = cashReportModel(report, i18n.language, t)
  const canExport = () => query.canUse() && report.canExport
  const freeze = async () => {
    if (!canExport() || busy) return
    setBusy(true); setStatus('')
    try { await freezeCashReport(api, period, canExport); setStatus('exportSaved') }
    catch { setStatus('exportFailed') }
    finally { setBusy(false); query.refetch() }
  }
  const download = async (id: string, format: 'csv' | 'json') => {
    if (!query.canUse() || busy) return
    setBusy(true); setStatus('')
    try { await downloadCashReport(id, format, period, readToken?.() ?? null, query.canUse, entityId) }
    catch { setStatus('exportFailed') }
    finally { setBusy(false) }
  }
  return <>
    <CashBalances balances={report.balances} through={period.until} />
    <section className="grid gap-3">
      <h2 className="text-base font-semibold">{t('cashReports.cashFlow')}</h2>
      <p>{t('cashReports.cashFlowHelp')}</p>
      <FinanceDataTable model={model.total} onOpen={currency => { if (query.canUse()) onFilter('sourceCurrency', currency) }} />
      {model.converted && <div className="grid gap-2">
        <h3 className="text-sm font-semibold">{model.converted.title}</h3>
        <FinanceDataTable model={model.converted} />
        <p>{t('cashReports.rateHelp')}</p>
        {report.excludedMissingRate > 0 && <div className="grid gap-2">
          <p role="status">{t('cashReports.missingSummary', { count: report.excludedMissingRate })}</p>
          <button type="button" className={secondary + ' justify-self-start'}
            onClick={() => { if (query.canUse()) void open(financeSettingsPath('reporting')) }}>
            {t('bankSettings.settings')} › {t('bankSettings.tabs.reporting')}
          </button>
        </div>}
        {report.excludedOutOfRange > 0 && <p role="status">{t('cashReports.rangeSummary', { count: report.excludedOutOfRange })}</p>}
      </div>}
    </section>
    <section className="grid gap-3">
      <h2 className="text-base font-semibold">{model.sources.title}</h2>
      <FinanceDataTable model={model.sources} onOpen={path => { if (query.canUse()) void open(path) }} />
      <FinancePagedFooter hideWhenSingle inListLayout page={report.page} pageSize={FINANCE_CASH_PAGE_SIZE}
        total={report.total} onPageChange={page => onFilter('page', String(page))} />
    </section>
    <section className="grid gap-3">
      <h2 className="text-base font-semibold">{t('cashReports.accountantExport')}</h2>
      <button className={secondary + ' justify-self-start'} type="button" onClick={() => {
        if (query.canUse()) void open('/finance/live/month-end')
      }}>{t('cashReports.monthEnd')}</button>
      {report.canExport && <p>{t('cashReports.exportHelp')}</p>}
      {report.canExport && <button className={secondary + ' justify-self-start'} type="button" disabled={busy}
        onClick={() => { void freeze() }}>{t('cashReports.freezeExport')}</button>}
      {status && <p role="status">{t('cashReports.' + status)}</p>}
      {model.exports.length > 0 && <ul className="grid gap-2" aria-label={t('cashReports.recentExports')}>
        {model.exports.map(row => <li key={row.id} className="flex flex-wrap items-center gap-2">
          <span>{row.label}</span>
          {(['csv', 'json'] as const).map(format => <button key={format} className={secondary} type="button" disabled={busy}
            aria-label={t(format === 'csv' ? 'cashReports.downloadcsv' : 'cashReports.downloadjson', { date: row.label })}
            onClick={() => { void download(row.id, format) }}>{t('cashReports.' + format)}</button>)}
        </li>)}
      </ul>}
    </section>
  </>
}

function CashPeriodForm({ selection, periodKey, onApply }: {
  selection: ReportQuery; periodKey: string; onApply: (period: FinanceReportPeriod) => void
}) {
  const { t } = useTranslation('finance')
  const initial = { periodKey, since: selection.since, until: selection.until, currency: selection.currency ?? '', invalid: false }
  const [editor, setEditor] = useState(initial)
  if (editor.periodKey !== periodKey) setEditor(initial)
  return <ReportingForm model={cashReportFormModel(editor, t)} blank={t('cashReports.originalCurrencies')} busy={false}
    onChange={(id, value) => setEditor(previous => ({ ...previous, [id]: value, invalid: false }))}
    onSubmit={event => {
      event.preventDefault()
      const parsed = FinanceReportPeriodSchema.safeParse({
        since: editor.since, until: editor.until, currency: editor.currency || undefined,
      })
      if (parsed.success) onApply(parsed.data)
      else setEditor(previous => ({ ...previous, invalid: true }))
    }}>
    {editor.invalid && <p role="alert">{t('cashReports.invalidPeriod')}</p>}
  </ReportingForm>
}

export function CashReportsWorkspace() {
  const { t } = useTranslation('finance')
  const open = useOpenRoute()
  const overview = useCashOverview()
  const [params, patchParams] = useSearchParamPatch(['page'])
  const [view, setView] = useTabParam('view', reportViews, 'cash', { clears: filterParams })
  const [lastThrough, setLastThrough] = useState<string>()
  if (overview.data && overview.data.through !== lastThrough) setLastThrough(overview.data.through)
  const through = overview.data?.through ?? lastThrough
  const selection = through ? FinanceCashReportQuerySchema.safeParse({
    since: params.get('since') || through.slice(0, 8) + '01', until: params.get('until') || through,
    currency: params.get('currency') || undefined, sourceCurrency: params.get('sourceCurrency') || undefined,
    flow: params.get('flow') || undefined, page: params.get('page') || undefined,
  }) : undefined
  const active: ReportQuery | undefined = selection?.success ? selection.data : through ? { since: through.slice(0, 8) + '01', until: through, page: 1 } : undefined
  const period = active && {
    since: active.since, until: active.until, ...(active.currency && { currency: active.currency }),
  }
  const onFilter = (key: string, value: string) => patchParams({ [key]: value || null })
  const periodKey = JSON.stringify(period)
  return <div className="flex h-full min-h-0 min-w-0 flex-col" data-nessie-private>
    <FinanceFilterHeader
      count={[params.has(view === 'cash' ? 'since' : 'from') || params.has('until'),
        params.has('currency'), params.has('sourceCurrency'), params.has('flow'), params.has('account')].filter(Boolean).length}
      onClear={() => patchParams(Object.fromEntries(filterParams.filter(k => k !== 'statement').map(k => [k, null])))}
      filters={<>
        {view === 'accounting' && through && <LedgerReportFilters through={through} />}
        {view === 'cash' && active && <>
          <CashPeriodForm periodKey={periodKey} selection={active} onApply={value =>
            patchParams({ since: value.since, until: value.until, currency: value.currency ?? null },
              { clear: ['sourceCurrency', 'flow', 'page'] })} />
          <div className="flex flex-wrap gap-3">
            <FormField label={t('cashReports.flow')}><Select value={active.flow ?? ''} onChange={e => onFilter('flow', e.target.value)}>
              <option value="">{t('cashReports.allEntries')}</option>
              {reportFlows.map(flow => <option key={flow} value={flow}>{t('cashReports.' + flow)}</option>)}
            </Select></FormField>
            <FormField label={t('cash.currency')}><Select value={active.sourceCurrency ?? ''} onChange={e => onFilter('sourceCurrency', e.target.value)}>
              <option value="">{t('cashReports.originalCurrencies')}</option>
              {cashReportCurrencyOptions.map(item => <option key={item.id} value={item.id}>{item.label}</option>)}
            </Select></FormField>
          </div>
        </>}
      </>}
      title={t('menu.reports')} onBack={() => { void open('/finance') }}
    />
    <FinanceListLayout>
      <FinanceViewTabs label={t('menu.reports')} value={view} onChange={setView} items={[
        { value: 'cash', label: t('ledgerStatements.cash') }, { value: 'accounting', label: t('ledgerStatements.title') },
      ]}>
        {overview.isError ? <FinanceReadState error={overview.error} retry={overview.refetch} minHeight />
          : view === 'accounting' && through ? <LedgerStatementsWorkspace through={through} />
            : view === 'cash' && active && period
              ? <CashReportResults key={periodKey} period={period} selection={active} onFilter={onFilter} />
              : <p role="status">{t('cash.loading')}</p>}
      </FinanceViewTabs>
    </FinanceListLayout>
  </div>
}
