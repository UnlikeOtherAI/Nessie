import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import { useSearchParams } from 'react-router-dom'
import type {
  FinanceLedgerActivityQuery, FinanceLedgerStatement, FinanceLedgerStatementQuery,
} from '@nessie/schemas/finance-general-ledger-statements'
import {
  downloadLedgerStatement, useLedgerActivity, useLedgerStatement,
} from '../../../../facades/finance-ledger-statements'
import { useOpenRoute } from '../../../../navigation/useOpenRoute'
import { useTabParam } from '../../../../navigation/useTabParam'
import { useOptionalAuthSession } from '../../../../providers/AuthSessionProvider'
import { useFinancePageAdmission } from '../../../../providers/useFinancePageAdmission'
import { FinanceViewTabs } from '../FinanceViewTabs'
import { FinanceListFooter } from '../FinanceListLayout'
import { PaginationFooter } from '../../../shared/PaginationFooter'
import { FinanceDataTable } from '../FinanceDataTable'
import { ReportingForm } from './ReportingForm'
import {
  applyLedgerPeriod, clearLedgerActivity, ledgerActivityJournalPath, ledgerActivityMode, ledgerActivityModel,
  ledgerPeriodFormModel, ledgerStatementLabel, ledgerStatementModel, ledgerStatementSelection,
  ledgerStatements, type LedgerPeriodDates,
} from './ledger-statement-model'

const reportsPath = '/finance/live/cash/reports'
const ledgerPath = '/finance/live/general-ledger'
const secondary = 'admin-button admin-button-secondary admin-button-wrap min-h-11'

function LedgerPeriodForm({ periodKey, selection, onApply }: {
  periodKey: string; selection: LedgerPeriodDates; onApply: (dates: LedgerPeriodDates) => boolean
}) {
  const { t } = useTranslation('finance')
  const initial: { periodKey: string; draft: LedgerPeriodDates | null; invalid: boolean } = {
    periodKey, draft: null, invalid: false,
  }
  const [editor, setEditor] = useState(initial)
  // A route change resets the draft without replacing the focused Apply button.
  if (editor.periodKey !== periodKey) setEditor(initial)
  const dates = editor.draft ?? selection
  return <ReportingForm model={ledgerPeriodFormModel(dates, t)} blank="" busy={false}
    onChange={(id, value) => setEditor(previous => ({
      ...previous, draft: { ...(previous.draft ?? selection), [id]: value }, invalid: false,
    }))}
    onSubmit={event => {
      event.preventDefault()
      if (!onApply(dates)) setEditor(previous => ({ ...previous, invalid: true }))
    }}>
    {editor.invalid && <p role="alert">{t('cashReports.invalidPeriod')}</p>}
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
  const model = activity && ledgerActivityModel(activity, i18n.language, t)
  return <>
    <button type="button" className={secondary + ' justify-self-start'} onClick={back}>
      {t('ledgerStatements.back')}
    </button>
    {query.isError ? <LedgerReadError retry={query.refetch} /> : !activity || !model
      ? <p role="status">{t('cash.loading')}</p>
      : <section className="grid gap-3">
        <h2 className="text-base font-semibold">{model.table.title}</h2>
        <p>{model.period}{' · '}<bdi>{model.amount}</bdi></p>
        <FinanceDataTable model={model.table} onOpen={lineId => {
          const path = ledgerActivityJournalPath(activity, lineId)
          if (path && query.canUse()) void open(path)
        }} />
        {(activity.page > 1 || activity.hasNext) && <FinanceListFooter><PaginationFooter
          page={activity.page - 1} pageSize={25} pageCount={activity.hasNext ? activity.page + 1 : activity.page}
          label="" showPageSize={false} canNext={activity.hasNext} canPrevious={activity.page > 1}
          onPageSizeChange={() => undefined}
          onPageChange={page => { if (query.canUse()) changePage(page + 1) }} /></FinanceListFooter>}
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
  const [statement, , , updateSearch] = useTabParam('statement', ledgerStatements, 'trial_balance')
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
      view: 'accounting', statement, account, mode: ledgerActivityMode[statement],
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
  const [kind, setStatement] = useTabParam('statement', ledgerStatements, 'trial_balance')
  const { statement, activity } = ledgerStatementSelection(params, through)
  const changePage = (page: number) => {
    const next = new URLSearchParams(params)
    next.set('activityPage', String(page))
    setParams(next, { replace: true })
  }
  const back = () => { void open(reportsPath + '?' + clearLedgerActivity(params).toString(), { replace: true }) }
  if (activity) return <LedgerActivityView id={activity.id} selection={activity.query}
    back={back} changePage={changePage} />
  return <FinanceViewTabs label={t('ledgerStatements.title')} value={kind} onChange={setStatement}
    items={ledgerStatements.filter(value => value !== 'earnings' || kind === value)
      .map(value => ({ value, label: ledgerStatementLabel(value, t) }))}>
    <p>{t('ledgerStatements.coverage')}</p>
    {statement ? <LedgerStatementView selection={statement} />
      : <p role="alert">{t('cashReports.invalidPeriod')}</p>}
  </FinanceViewTabs>
}

export function LedgerReportFilters({ through }: { through: string }) {
  const admission = useFinancePageAdmission()
  const [params, setParams] = useSearchParams()
  const { key, dates, activity } = ledgerStatementSelection(params, through)
  const apply = (draft: LedgerPeriodDates) => {
    const next = applyLedgerPeriod(params, draft)
    if (!next) return false
    setParams(next, { replace: true })
    return true
  }
  if (activity) return null
  return <>
    <LedgerPeriodForm key={admission.identity} periodKey={key} selection={dates} onApply={apply} />
  </>
}
