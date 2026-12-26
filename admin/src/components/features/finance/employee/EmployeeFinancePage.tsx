import { useEffect, useState } from 'react'
import { useLocation, useParams, useSearchParams } from 'react-router-dom'
import { useTranslation } from 'react-i18next'
import { z } from 'zod'
import type { EmployeeReceiptRow } from '@nessie/schemas/finance-cash'
import { formatFinanceDisplayMoney } from '../../../../facades/finance-display-money'
import { cashReceiptPath } from '../../../../facades/finance-cash/receipts'
import { bankDate, bankInstant } from '../../../../facades/finance-cash/bank-model'
import { Icon } from '../../../primitives/icons'
import { Pill, type PillTone } from '../../../primitives/Pill'
import { cashErrorKey } from '../../../../facades/finance-cash/api'
import { useOpenRoute } from '../../../../navigation/useOpenRoute'
import { useTabParam } from '../../../../navigation/useTabParam'
import { useApiClient } from '../../../../providers/ApiClientProvider'
import { useOptionalAuthSession } from '../../../../providers/AuthSessionProvider'
import { downloadAuthedPath } from '../../../../lib/uploads'
import { DataTable } from '../../../shared/DataTable'
import { KeyValueList } from '../../../shared/KeyValueList'
import { Input } from '../../../shared/FormControls'
import { FormField } from '../../../shared/FormField'
import { PageBody, PageFooter } from '../../../shared/PageBody'
import { PaginationFooter } from '../../../shared/PaginationFooter'
import { ScreenHeader } from '../../../shared/ScreenHeader'
import { TabBar } from '../../../primitives/TabBar'
import { EmployeeReceiptForm } from './EmployeeReceiptForm'
import { ReceiptCamera } from '../cash/CashReceiptOriginal'
import { PayrollTimePage, useTime } from '../payroll-time/PayrollTimePage'
import { OwnPayrollDetails, useOwnPayrollDetails } from './OwnPayrollDetails'
import { OwnPayslips } from './OwnPayslips'
import { mePath, ownApi, reviewApi, reviewPath, useEmployeeReceipts, useOwnPayslips } from './useEmployeeFinance'
import { FinanceBusinessLine } from '../entities/FinanceBusinessLine'
import { useActiveFinanceEntity, withFinanceEntityParam } from '../../../../facades/finance-entities/active-entity'

const tabs = ['receipts', 'payslips', 'details', 'time'] as const
const detailPath = (id: string, staff: boolean) => staff ? reviewPath + '&submission=' + id : mePath + '/receipts/' + id

const receiptTones = { sent: 'info', accepted: 'success', returned: 'warning' } satisfies Record<EmployeeReceiptRow['state'], PillTone>

function ReceiptStatus({ row }: { row: EmployeeReceiptRow }) {
  const { t } = useTranslation('finance')
  return <div className="flex min-w-0 max-w-full flex-wrap items-baseline gap-x-2 gap-y-1">
    <Pill uppercase={false} tone={receiptTones[row.state]}>{t('employee.' + row.state)}</Pill>
    {row.reason && <span className="min-w-0 [overflow-wrap:anywhere]">{row.reason}</span>}
  </div>
}

function ReceiptFacts({ facts }: { facts: EmployeeReceiptRow['facts'] }) {
  const { t, i18n } = useTranslation('finance')
  const { label, date, money, paidBy, merchant, vatAmount } = facts
  return <KeyValueList className="w-full min-w-0 [overflow-wrap:anywhere]" items={[
    [t('cash.description'), label], [t('cash.merchant'), merchant],
    [t('cash.amount'), formatFinanceDisplayMoney(money, i18n.language, 'symbol')],
    [t('cash.date'), bankDate(date, i18n.language)],
    [t('cash.vatAmount'), vatAmount && formatFinanceDisplayMoney({ ...money, amount: vatAmount }, i18n.language, 'symbol')],
    [t('employee.whoPaid'), t(paidBy === 'company' ? 'employee.company' : 'employee.personal')],
  ].filter(([, value]) => value).map(([name, value]) => ({ label: name, value }))} />
}

function EmployeeReceiptDetail({ row, staff, canUse, refresh }: {
  row: EmployeeReceiptRow; staff: boolean; canUse: () => boolean; refresh: () => void
}) {
  const { t, i18n } = useTranslation('finance')
  const api = useApiClient()
  const open = useOpenRoute()
  const session = useOptionalAuthSession()
  const [reason, setReason] = useState('')
  const [returning, setReturning] = useState(false)
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)
  const { hasMultiple } = useActiveFinanceEntity()
  // A staff row says whose books hold the receipt. The file and the decision go to those books.
  const owned = (path: string) => withFinanceEntityParam(path, row.entityId ?? null, false)
  const decide = async (note?: string) => {
    if (!canUse() || busy) return
    setError('')
    setBusy(true)
    try {
      await api.post(owned(reviewApi + '/' + row.id), { revision: row.revision, ...(note && { reason: note }) })
      refresh()
    } catch (failure) { setError(cashErrorKey(failure)) }
    finally { setBusy(false) }
  }
  const pastReturns = row.returns
  // A return and its resend advance the revision twice. Earlier cycles may predate the archive.
  const missingReturns = pastReturns !== undefined && pastReturns.length < Math.floor((row.revision - 1) / 2)
  return <section className="grid min-w-0 max-w-xl justify-items-start gap-3">
    <ReceiptStatus row={row} />
    <ReceiptFacts facts={row.facts} />
    {pastReturns && (pastReturns.length > 0 || missingReturns) && <details className="w-full min-w-0">
      <summary className="cursor-pointer py-2">{t('employee.previousSubmissions')}</summary>
      <ol className="grid gap-4">{pastReturns.map(entry => <li key={entry.revision} className="grid gap-2">
        <h3 className="font-medium">{t('employee.submittedOn', { when: bankInstant(entry.submittedAt, i18n.language) })}</h3>
        <ReceiptFacts facts={entry.facts} />
        <p className="[overflow-wrap:anywhere]">{entry.reviewedAt &&
          <span>{t('employee.returnedOn', { when: bankInstant(entry.reviewedAt, i18n.language) })} · </span>}{entry.reason}</p>
      </li>)}</ol>
      {missingReturns && <p>{t('employee.earlierUnavailable')}</p>}
    </details>}
    <button className="admin-button admin-button-secondary admin-button-wrap employee-receipt-download" onClick={() => {
      if (canUse()) void downloadAuthedPath(owned((staff ? reviewApi : ownApi) + '/' + row.id + '/original'), row.filename,
        session?.token ?? null).catch(() => setError('unavailable'))
    }}><Icon name="download" /><span className="grid min-w-0 text-start">
      <span>{t('cash.download')}</span><span className="font-normal text-[color:var(--tx2)] [overflow-wrap:anywhere]">{row.filename}</span>
    </span></button>
    {staff && row.state === 'accepted' && row.receiptId && <button type="button" className="admin-button admin-button-primary"
      onClick={() => {
        if (!canUse() || !row.receiptId) return
        const path = cashReceiptPath(row.receiptId)
        void open(hasMultiple ? owned(path) : path)
      }}>{t('cash.openReceipt')}</button>}
    {staff && row.state === 'sent' && <div className="flex flex-wrap gap-2">
      <button disabled={busy} className="admin-button admin-button-primary" onClick={() => { void decide() }}>{t('employee.accept')}</button>
      <button disabled={busy} className="admin-button admin-button-secondary" onClick={() => setReturning(true)}>{t('employee.return')}</button>
    </div>}
    {staff && returning && row.state === 'sent' && <form onSubmit={e => { e.preventDefault(); void decide(reason.trim()) }}>
      <FormField label={t('employee.reason')}><Input value={reason} maxLength={500} required onChange={e => setReason(e.target.value)} /></FormField>
      <button disabled={busy || !reason.trim()} className="admin-button admin-button-primary">{t('employee.return')}</button>
    </form>}
    {!staff && row.state === 'returned' && <EmployeeReceiptForm row={row} canUse={canUse} onSaved={refresh} />}
    {error && <p role="alert">{t(error === 'unavailable' ? 'employee.uncertain' : 'cash.' + error)}</p>}
  </section>
}

export function EmployeeFinancePage({ staff = false }: { staff?: boolean }) {
  const { pathname } = useLocation()
  const route = useParams()
  const [params] = useSearchParams()
  const page = z.coerce.number().int().positive().max(1000000).catch(1).parse(params.get('page'))
  const open = useOpenRoute()
  const { t, i18n } = useTranslation('finance')
  const { t: timeCopy } = useTranslation('payrollTime')
  const creating = pathname === mePath + '/receipts/new'
  const reference = (staff ? params.get('submission') : route.submissionId) ?? undefined
  const query = useEmployeeReceipts(staff, reference ? 1 : page, reference)
  const payroll = useOwnPayslips(!staff && !creating && !reference)
  const details = useOwnPayrollDetails(!staff && !creating && !reference)
  const { t: payrollCopy } = useTranslation('financePayroll')
  const [tab, setTab] = useTabParam('tab', tabs, 'receipts')
  const { query: time } = useTime(true, new URLSearchParams(), !staff && !creating && !reference)
  const timeAvailable = !!(time.canUse() && time.data?.periods.length)
  const showingDetails = !creating && !reference && !staff && tab === 'details' &&
    (details.isLoading || details.isError || details.data?.available)
  const showingTime = !creating && !reference && !staff && tab === 'time'
  const showingPay = !creating && !reference && !staff && tab === 'payslips' && (payroll.data?.available || payroll.isError)
  const detail = reference ? query.data?.rows.find(row => row.id === reference) : undefined
  // A link can open a receipt that another business holds. The page changes to that business before it
  // shows the receipt, so it is never read or decided under another one's name.
  const { entities, bookEntityId, selectEntity } = useActiveFinanceEntity()
  const owner = (staff && detail?.entityId) || null
  const elsewhere = owner !== null && owner !== bookEntityId
  const switchTo = elsewhere && entities.some(entity => entity.id === owner) ? owner : null
  useEffect(() => {
    if (switchTo) selectEntity(switchTo)
  }, [selectEntity, switchTo])
  const base = staff ? reviewPath : mePath
  const title = creating ? t('cash.action.receipt') : reference ? t('cash.receipt') : t(staff ? 'employee.queue' : 'employee.title')
  return <div className="flex h-full min-h-0 min-w-0 flex-col" data-nessie-private>
    <ScreenHeader title={title} onBack={() => { void open(creating || reference ? base : staff ? '/finance/live/cash/receipts' : '/finance') }}
      actions={!staff && !reference && !creating && !showingPay && !showingTime && !showingDetails && query.data ? [{ id: 'add', label: t('cash.action.receipt'),
        priority: 100, primary: true, onSelect: () => { if (query.canUse()) void open(mePath + '/receipts/new?draft=' + crypto.randomUUID()) } }] : []} />
    <PageBody><div className="grid gap-4">
      {staff && (!reference || (detail && !elsewhere)) && <FinanceBusinessLine />}
      {!staff && !reference && !creating && (details.data?.available || showingDetails || timeAvailable || showingTime || payroll.data?.available || tab === 'payslips' && payroll.isError) &&
        <TabBar ariaLabel={t('employee.title')} value={tab} onChange={setTab}
          items={[...(payroll.data?.available || showingPay ? [{ value: 'payslips' as const, label: t('employee.payslips') }] : []),
            { value: 'receipts', label: t('menu.receipts') },
            ...(details.data?.available || showingDetails ? [{ value: 'details' as const, label: payrollCopy('details.title') }] : []),
            ...(timeAvailable || showingTime ? [{ value: 'time' as const, label: timeCopy('title') }] : [])]} />}
      <ReceiptCamera active={creating && !query.isError} key={creating ? params.toString() : undefined}>
        {showingDetails ? <OwnPayrollDetails query={details} /> : showingTime ? <PayrollTimePage own /> : showingPay ? <OwnPayslips query={payroll} /> : query.isError ? <div role="alert">
          <p>{t(cashErrorKey(query.error) === 'denied' ? 'cash.denied' : 'employee.unavailable')}</p>
          <button className="admin-button admin-button-secondary" onClick={query.refetch}>{t('cash.retry')}</button></div>
          : !query.data ? <p role="status">{t('cash.loading')}</p>
          : creating ? <EmployeeReceiptForm draftId={z.string().uuid().safeParse(params.get('draft')).data}
              canUse={query.canUse} onSaved={id => { void open(detailPath(id, false)) }} />
          : reference ? switchTo ? <p role="status">{t('cash.loading')}</p>
            : detail ? <EmployeeReceiptDetail key={detail.id} row={detail} staff={staff}
              canUse={query.canUse} refresh={query.refetch} />
            : <p>{t('cash.recordMissing')}</p>
          : <>
            {!staff && !query.data.rows.length && <p>{t('employee.intro')}</p>}
            <DataTable expandable={false} stackBelowSm rows={query.data.rows} rowKey={row => row.id} label={t('menu.receipts')}
              empty={t('employee.empty')} onRowClick={row => { if (query.canUse()) void open(detailPath(row.id, staff)) }}
              rowActionLabel={row => row.facts.label} columns={[
                { key: 'what', header: t('cash.description'), render: row => <span className="[overflow-wrap:anywhere]">{row.facts.label}</span> },
                { key: 'amount', header: t('cash.amount'), render: row => formatFinanceDisplayMoney(row.facts.money, i18n.language, 'symbol') },
                { key: 'date', header: t('cash.date'), render: row => bankDate(row.facts.date, i18n.language) },
                { key: 'state', header: t('cash.status'), render: row => <ReceiptStatus row={row} /> },
              ]} />
          </>}
      </ReceiptCamera>
    </div></PageBody>
    {!creating && !reference && !showingPay && !showingTime && !showingDetails && query.data &&
      (page > 1 || query.data.more) && <PageFooter>
      <PaginationFooter label="" positionLabel={t('live.pageLabel', { page })} page={page - 1} pageCount={page + Number(query.data.more)}
        canPrevious={page > 1} canNext={query.data.more} pageSize={25} showPageSize={false}
        onPageSizeChange={() => undefined} onPageChange={next => { void open(base + (staff ? '&' : '?') + 'page=' + (next + 1)) }} />
    </PageFooter>}
  </div>
}
