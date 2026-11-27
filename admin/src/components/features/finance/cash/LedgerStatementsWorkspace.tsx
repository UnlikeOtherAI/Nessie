import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import { useSearchParams } from 'react-router-dom'
import {
  FinanceLedgerActivityQuerySchema, FinanceLedgerStatementQuerySchema, type FinanceLedgerActivityMode,
  type FinanceLedgerActivityQuery, type FinanceLedgerStatement, type FinanceLedgerStatementQuery,
} from '@nessie/schemas/finance-general-ledger-statements'
import {
  downloadLedgerStatement, useLedgerActivity, useLedgerStatement,
} from '../../../../facades/finance-ledger-statements'
import { useOpenRoute } from '../../../../navigation/useOpenRoute'
import { useTabParam } from '../../../../navigation/useTabParam'
import { useOptionalAuthSession } from '../../../../providers/AuthSessionProvider'
import { formatNativeSummaryAmount } from '../../../../facades/finance-native-summary/presentation'
import { TabBar } from '../../../primitives/TabBar'
import { PaginationFooter } from '../../../shared/PaginationFooter'
import { FinanceDataTable } from '../FinanceDataTable'
import { ReportingForm } from './ReportingForm'
import {
  ledgerAccountLabel, ledgerActivityModel, ledgerStatementLabel, ledgerStatementModel,
  ledgerStatements, type LedgerStatementKind,
} from './ledger-statement-model'

const reportsPath = '/finance/live/cash/reports'
const ledgerPath = '/finance/live/general-ledger'
const secondary = 'admin-button admin-button-secondary admin-button-wrap min-h-11'
const statementActivityMode: Record<LedgerStatementKind, FinanceLedgerActivityMode> = {
  trial_balance: 'closing', profit_and_loss: 'period', balance_sheet: 'closing', earnings: 'prior',
}

function LedgerPeriodForm({ selection, onApply }: {
  selection: FinanceLedgerStatementQuery; onApply: (selection: FinanceLedgerStatementQuery) => void
}) {
  const { t } = useTranslation('finance')
  const [dates, setDates] = useState({ from: selection.from, until: selection.until })
  const [invalid, setInvalid] = useState(false)
  return <ReportingForm
    model={{ title: t('cashReports.period'), submitLabel: t('cashReports.apply'),
      fields: ['from', 'until'].map(id => ({
        id, label: t(id === 'from' ? 'cash.from' : 'cash.to'), control: 'calendar' as const, required: true,
        value: id === 'from' ? dates.from : dates.until, options: [],
      })) }}
    blank="" busy={false}
    onChange={(id, value) => { setInvalid(false); setDates(previous => ({ ...previous, [id]: value })) }}
    onSubmit={event => {
      event.preventDefault()
      const checked = FinanceLedgerStatementQuerySchema.safeParse(dates)
      if (checked.success) onApply(checked.data)
      else setInvalid(true)
    }}>
    {invalid && <p role="alert">{t('cashReports.invalidPeriod')}</p>}
  </ReportingForm>
}

function LedgerReadError({ retry }: { retry: () => void }) {
  const { t } = useTranslation('finance')
  return <div><p role="alert">{t('ledgerStatements.unavailable')}</p>
    <button className={secondary} type="button" onClick={retry}>{t('cash.retry')}</button></div>
}

function LedgerActivityView({ id, selection, back, changePage }: {
  id: string; selection: FinanceLedgerActivityQuery; back: () => void; changePage: (page: number) => void
}) {
  const { t, i18n } = useTranslation('finance')
  const open = useOpenRoute()
  const query = useLedgerActivity(id, selection)
  const activity = query.data
  const accountAmount = activity && (activity.mode === 'closing' ? activity.account.closingAmount
    : activity.mode === 'period' ? activity.account.periodAmount : activity.account.priorAmount)
  return <>
    <button type="button" className={secondary + ' justify-self-start'} onClick={back}>
      {t('ledgerStatements.back')}
    </button>
    {query.isError ? <LedgerReadError retry={query.refetch} /> : !activity
      ? <p role="status">{t('cash.loading')}</p>
      : <section className="grid gap-3">
        <h2 className="text-base font-semibold">{ledgerAccountLabel(activity.account)}</h2>
        <p>{t('ledgerStatements.activityPeriod.' + activity.mode, { from: activity.from, until: activity.until })}
          {' · '}<bdi>{formatNativeSummaryAmount(accountAmount ?? '0', i18n.language)} {activity.currency}</bdi></p>
        <FinanceDataTable model={ledgerActivityModel(activity, i18n.language, t)} onOpen={lineId => {
          const line = activity.entries.find(item => item.id === lineId)
          if (line && query.canUse()) void open(ledgerPath + '/journals/' + line.journalId + '?'
            + new URLSearchParams({ throughSequence: activity.throughSequence }).toString())
        }} />
        {(activity.page > 1 || activity.hasNext) && <PaginationFooter
          page={activity.page - 1} pageSize={25} pageCount={activity.hasNext ? activity.page + 1 : activity.page}
          label="" showPageSize={false} canNext={activity.hasNext} canPrevious={activity.page > 1}
          onPageSizeChange={() => undefined} onPageChange={page => { if (query.canUse()) changePage(page + 1) }} />}
      </section>}
  </>
}

function LedgerStatementDownloads({ report, canUse }: { report: FinanceLedgerStatement; canUse: () => boolean }) {
  const { t } = useTranslation('finance')
  const readToken = useOptionalAuthSession()?.readCurrentToken
  const [busy, setBusy] = useState(false)
  const [failed, setFailed] = useState(false)
  const download = async (format: 'csv' | 'json') => {
    if (busy || !canUse()) return
    setBusy(true)
    setFailed(false)
    try { await downloadLedgerStatement(report, format, readToken?.() ?? null, canUse) }
    catch { if (canUse()) setFailed(true) }
    finally { setBusy(false) }
  }
  return <>
    <div className="flex flex-wrap gap-2">
      {(['csv', 'json'] as const).map(format => <button key={format} type="button" className={secondary}
        aria-label={t('ledgerStatements.download', { format: format.toUpperCase() })} disabled={busy}
        onClick={() => { void download(format) }}>{t('cashReports.' + format)}</button>)}
    </div>
    {failed && <p role="alert">{t('cashReports.exportFailed')}</p>}
  </>
}

function LedgerStatementView({ selection }: { selection: FinanceLedgerStatementQuery }) {
  const { t, i18n } = useTranslation('finance')
  const open = useOpenRoute()
  const [statement, setStatement, , updateSearch] = useTabParam('statement', ledgerStatements, 'trial_balance')
  const query = useLedgerStatement(selection)
  const report = query.data?.statement
  if (query.isError) return <LedgerReadError retry={query.refetch} />
  if (!query.data) return <p role="status">{t('cash.loading')}</p>
  if (!report) return <div className="grid gap-2">
    <p>{t('ledgerStatements.noBook')}</p>
    <button type="button" className={secondary + ' justify-self-start'} onClick={() => {
      if (query.canUse()) void open(ledgerPath)
    }}>{t('ledgerStatements.ledger')}</button>
  </div>
  const model = ledgerStatementModel(report, statement, i18n.language, t)
  const canOpen = (id: string) => report.accounts.some(account => account.id === id)
    || (statement === 'balance_sheet' && (id === 'prior_earnings' || id === 'period_earnings'))
  const pin = (params: URLSearchParams) => {
    params.set('from', report.from); params.set('until', report.until)
    params.set('bookId', report.bookId); params.set('throughSequence', report.throughSequence)
  }
  const openAccount = (account: string) => {
    if (!query.canUse()) return
    if (account === 'prior_earnings' || account === 'period_earnings') {
      updateSearch(params => {
        pin(params)
        params.set('statement', account === 'prior_earnings' ? 'earnings' : 'profit_and_loss')
      })
      return
    }
    const params = new URLSearchParams({
      view: 'accounting', statement, account, mode: statementActivityMode[statement],
    })
    pin(params)
    void open(reportsPath + '?' + params.toString())
  }
  return <section className="grid gap-3">
    <p><bdi>{report.from} – {report.until}</bdi>{' · '}
      {t('ledgerStatements.position', { currency: report.currency, sequence: report.throughSequence })}</p>
    <button type="button" className={secondary + ' justify-self-start'} onClick={() => {
      if (query.canUse()) void open(ledgerPath + '/sources?' + new URLSearchParams({
        from: report.from, until: report.until, throughSequence: report.throughSequence,
      }).toString())
    }}>{t('ledgerStatements.sources')}</button>
    <TabBar ariaLabel={t('ledgerStatements.title')} value={statement} onChange={setStatement}
      items={ledgerStatements.filter(kind => kind !== 'earnings' || statement === kind)
        .map(value => ({ value, label: ledgerStatementLabel(value, t) }))} />
    <FinanceDataTable model={model} canOpen={canOpen} onOpen={openAccount} />
    {selection.throughSequence === undefined && <button type="button" className={secondary + ' justify-self-start'}
      onClick={() => { if (query.canUse()) updateSearch(pin) }}>{t('ledgerStatements.pin')}</button>}
    <LedgerStatementDownloads key={[report.bookId, report.throughSequence, report.from, report.until].join(':')}
      report={report} canUse={query.canUse} />
  </section>
}

export function LedgerStatementsWorkspace({ through }: { through: string }) {
  const { t } = useTranslation('finance')
  const open = useOpenRoute()
  const [params, setParams] = useSearchParams()
  const selectionInput = {
    from: params.get('from') ?? through.slice(0, 8) + '01', until: params.get('until') ?? through,
    bookId: params.get('bookId') ?? undefined, throughSequence: params.get('throughSequence') ?? undefined,
  }
  const selection = FinanceLedgerStatementQuerySchema.safeParse(selectionInput)
  const account = params.get('account')
  const activity = FinanceLedgerActivityQuerySchema.safeParse({
    ...selectionInput, mode: params.get('mode'), page: params.get('activityPage') ?? undefined,
  })
  const update = (change: (next: URLSearchParams) => void) => {
    const next = new URLSearchParams(params)
    change(next)
    setParams(next, { replace: true })
  }
  const clearAccount = (next: URLSearchParams) =>
    ['account', 'mode', 'activityPage'].forEach(key => next.delete(key))
  const apply = ({ from, until }: FinanceLedgerStatementQuery) => update(next => {
    clearAccount(next)
    next.delete('bookId'); next.delete('throughSequence')
    next.set('from', from); next.set('until', until)
  })
  const back = () => {
    const next = new URLSearchParams(params)
    clearAccount(next)
    void open(reportsPath + '?' + next.toString(), { replace: true })
  }
  if (account && activity.success) return <LedgerActivityView id={account} selection={activity.data}
    back={back} changePage={page => update(next => next.set('activityPage', String(page)))} />
  const dates = selection.success ? selection.data : { from: through.slice(0, 8) + '01', until: through }
  return <>
    <p>{t('ledgerStatements.coverage')}</p>
    <LedgerPeriodForm key={dates.from + ':' + dates.until} selection={dates} onApply={apply} />
    {selection.success ? <LedgerStatementView selection={selection.data} />
      : <p role="alert">{t('cashReports.invalidPeriod')}</p>}
  </>
}
