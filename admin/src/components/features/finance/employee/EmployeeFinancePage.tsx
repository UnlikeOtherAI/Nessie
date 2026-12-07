import { useState } from 'react'
import { useLocation, useParams, useSearchParams } from 'react-router-dom'
import { useTranslation } from 'react-i18next'
import { z } from 'zod'
import type { EmployeeReceiptRow } from '@nessie/schemas/finance-cash'
import { formatNativeSummaryAmount } from '../../../../facades/finance-native-summary/presentation'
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
import { PayrollTimePage, useTime } from '../payroll-time/PayrollTimePage'
import { OwnPayslips } from './OwnPayslips'
import { mePath, ownApi, reviewApi, reviewPath, useEmployeeReceipts, useOwnPayslips } from './useEmployeeFinance'

const tabs = ['receipts', 'payslips', 'time'] as const
const detailPath = (id: string, staff: boolean) => staff ? reviewPath + '&submission=' + id : mePath + '/receipts/' + id

function EmployeeReceiptDetail({ row, staff, canUse, refresh }: {
  row: EmployeeReceiptRow; staff: boolean; canUse: () => boolean; refresh: () => void
}) {
  const { t, i18n } = useTranslation('finance')
  const api = useApiClient()
  const session = useOptionalAuthSession()
  const [reason, setReason] = useState('')
  const [returning, setReturning] = useState(false)
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)
  const decide = async (note?: string) => {
    if (!canUse() || busy) return
    setError('')
    setBusy(true)
    try {
      await api.post(reviewApi + '/' + row.id, { revision: row.revision, ...(note && { reason: note }) })
      refresh()
    } catch (failure) { setError(cashErrorKey(failure)) }
    finally { setBusy(false) }
  }
  const { label, date, money, paidBy, merchant, vatAmount } = row.facts
  return <section className="grid max-w-xl justify-items-start gap-3">
    <p>{t('employee.' + row.state)}{row.reason && ' · ' + row.reason}</p>
    <KeyValueList className="w-full min-w-0 [overflow-wrap:anywhere]" items={[
      [t('cash.description'), label], [t('cash.merchant'), merchant],
      [t('cash.amount'), formatNativeSummaryAmount(money.amount, i18n.language) + ' ' + money.currency],
      [t('cash.date'), date], [t('cash.vatAmount'), vatAmount], [t('employee.whoPaid'), t(paidBy === 'company' ? 'employee.company' : 'employee.personal')],
    ].filter(([, value]) => value).map(([name, value]) => ({ label: name, value }))} />
    <button className="admin-button admin-button-secondary h-auto min-h-11 max-w-full whitespace-normal py-2 [overflow-wrap:anywhere]" onClick={() => {
      if (canUse()) void downloadAuthedPath((staff ? reviewApi : ownApi) + '/' + row.id + '/original', row.filename,
        session?.token ?? null).catch(() => setError('unavailable'))
    }}>{row.filename}</button>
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
  const creating = pathname === mePath + '/receipts/new'
  const reference = (staff ? params.get('submission') : route.submissionId) ?? undefined
  const query = useEmployeeReceipts(staff, reference ? 1 : page, reference)
  const payroll = useOwnPayslips(!staff && !creating && !reference)
  const [tab, setTab] = useTabParam('tab', tabs, 'receipts')
  const { query: time } = useTime(true, new URLSearchParams(), !staff && !creating && !reference)
  const timeAvailable = !!(time.canUse() && time.data?.periods.length)
  const showingTime = !creating && !reference && !staff && tab === 'time'
  const showingPay = !creating && !reference && !staff && tab === 'payslips' && (payroll.data?.available || payroll.isError)
  const detail = reference ? query.data?.rows.find(row => row.id === reference) : undefined
  const base = staff ? reviewPath : mePath
  const title = creating ? t('cash.action.receipt') : reference ? t('cash.receipt') : t(staff ? 'employee.queue' : 'employee.title')
  return <div className="flex h-full min-h-0 min-w-0 flex-col" data-nessie-private>
    <ScreenHeader title={title} onBack={() => { void open(creating || reference ? base : staff ? '/finance/live/cash/receipts' : '/finance') }}
      actions={!staff && !reference && !creating && !showingPay && !showingTime && query.data ? [{ id: 'add', label: t('cash.action.receipt'),
        priority: 100, primary: true, onSelect: () => { if (query.canUse()) void open(mePath + '/receipts/new?draft=' + crypto.randomUUID()) } }] : []} />
    <PageBody><div className="grid gap-4">
      {!staff && !reference && !creating && (timeAvailable || showingTime || payroll.data?.available || tab === 'payslips' && payroll.isError) &&
        <TabBar ariaLabel={t('employee.title')} value={tab} onChange={setTab}
          items={[...(payroll.data?.available || showingPay ? [{ value: 'payslips' as const, label: t('employee.payslips') }] : []),
            { value: 'receipts', label: t('menu.receipts') },
            ...(timeAvailable || showingTime ? [{ value: 'time' as const, label: t('payrollTime:title') }] : [])]} />}
      {showingTime ? <PayrollTimePage own /> : showingPay ? <OwnPayslips query={payroll} /> : query.isError ? <div role="alert">
        <p>{t(cashErrorKey(query.error) === 'denied' ? 'cash.denied' : 'employee.unavailable')}</p>
        <button className="admin-button admin-button-secondary" onClick={query.refetch}>{t('cash.retry')}</button></div>
        : !query.data ? <p role="status">{t('cash.loading')}</p>
        : creating ? <EmployeeReceiptForm draftId={z.string().uuid().safeParse(params.get('draft')).data}
            canUse={query.canUse} onSaved={id => { void open(detailPath(id, false)) }} />
        : reference ? detail ? <EmployeeReceiptDetail key={detail.id} row={detail} staff={staff}
            canUse={query.canUse} refresh={query.refetch} />
          : <p>{t('cash.recordMissing')}</p>
        : <>
          {!staff && !query.data.rows.length && <p>{t('employee.intro')}</p>}
          <DataTable expandable={false} stackBelowSm rows={query.data.rows} rowKey={row => row.id} label={t('menu.receipts')}
            empty={t('employee.empty')} onRowClick={row => { if (query.canUse()) void open(detailPath(row.id, staff)) }}
            rowActionLabel={row => row.facts.label} columns={[
              { key: 'what', header: t('cash.description'), render: row => row.facts.label },
              { key: 'amount', header: t('cash.amount'), render: row => formatNativeSummaryAmount(row.facts.money.amount, i18n.language) + ' ' + row.facts.money.currency },
              { key: 'date', header: t('cash.date'), render: row => row.facts.date },
              { key: 'state', header: t('cash.status'), render: row => t('employee.' + row.state) + (row.reason ? ' · ' + row.reason : '') },
            ]} />
        </>}
    </div></PageBody>
    {!creating && !reference && !showingPay && !showingTime && query.data &&
      (page > 1 || query.data.more) && <PageFooter>
      <PaginationFooter label="" positionLabel={t('live.pageLabel', { page })} page={page - 1} pageCount={page + Number(query.data.more)}
        canPrevious={page > 1} canNext={query.data.more} pageSize={25} showPageSize={false}
        onPageSizeChange={() => undefined} onPageChange={next => { void open(base + (staff ? '&' : '?') + 'page=' + (next + 1)) }} />
    </PageFooter>}
  </div>
}
