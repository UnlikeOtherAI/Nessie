import { FinanceAccessDoorway } from '../FinanceTeamAccess'
import { FinanceFilterHeader } from '../FinanceFilterHeader'
import { useEffect, useState } from 'react'
import { useSearchParams } from 'react-router-dom'
import { z } from 'zod'
import { useTranslation } from 'react-i18next'
import { FINANCE_CASH_PAGE_SIZE, type FinanceCashArea, type FinanceCashRow } from '@nessie/schemas/finance-cash'
import { cashErrorKey, useCashPage } from '../../../../facades/finance-cash/api'
import { cashAccountModel, cashAreaLabel, cashPagePath, cashRecordPath, cashWorkspaceModel } from '../../../../facades/finance-cash/presentation'
import type { CashAction } from '../../../../facades/finance-cash/form'
import { useOpenRoute } from '../../../../navigation/useOpenRoute'
import { cashReceiptPath } from '../../../../facades/finance-cash/receipts'
import { ScreenHeader } from '../../../shared/ScreenHeader'
import { PageBody, PageFooter } from '../../../shared/PageBody'
import { PaginationFooter } from '../../../shared/PaginationFooter'
import { FormField } from '../../../shared/FormField'
import { Input } from '../../../shared/FormControls'
import { FinanceDataTable } from '../FinanceDataTable'
import { CashForm } from './CashForm'
import { financeSettingsPath } from '../../../../navigation/finance-settings-paths'
import { CashReceiptDetail } from './CashReceiptDetail'
import { CashFacts } from './CashFacts'
import { CashReportsWorkspace } from './CashReportsWorkspace'
import { CashMovementDetail } from './CashMovementDetail'
import { CashEffectProposals } from './CashEffectProposals'
import { Icon } from '../../../primitives/icons'
import type { PageHeaderAction } from '../../../shared/ResponsivePageHeader'
import { SupplierTabs } from '../payables/SupplierTabs'
import { PayableWorkspace } from '../payables/PayableWorkspace'
import { CashLabelFilters } from './CashLabelFilters'
import { cashRecoveryPath, useCashRecoveryCapability } from '../../../../facades/finance-cash/recovery'

type Editor = { action: CashAction; selection?: FinanceCashRow }
function CashInventory({ area, accountId }: { area: FinanceCashArea; accountId?: string }) {
  const { t, i18n } = useTranslation('finance')
  const [params, setParams] = useSearchParams()
  const rawPage = Number(params.get('page') ?? '1')
  const page = Number.isSafeInteger(rawPage) && rawPage > 0 && rawPage <= 1000000 ? rawPage : 1
  const search = params.get('search') ?? ''
  const since = params.get('since') ?? '', until = params.get('until') ?? ''
  const categoryId = area === 'transactions' ? params.get('categoryId')?.toLowerCase() ?? '' : ''
  const tagId = area === 'transactions' ? params.get('tagId')?.toLowerCase() ?? '' : ''
  const schedule = z.string().uuid().safeParse(params.get('schedule'))
  const query = useCashPage(accountId ? 'transactions' : area, page, search, {
    ...(categoryId && { categoryId }), ...(tagId && { tagId }),
    ...(since && { since }), ...(until && { until }), ...(accountId && { accountId }),
    ...(area === 'transactions' && schedule.success && { scheduleId: schedule.data }),
  })
  const open = useOpenRoute()
  const data = query.data
  const recovery = useCashRecoveryCapability(area === 'transactions' && !accountId)
  const model = data && cashWorkspaceModel(data, i18n.language, t)
  const account = data?.selectedAccount
  const accountModel = account && cashAccountModel(account, Boolean(data?.write), i18n.language, t, until || undefined)
  const [editor, setEditor] = useState<Editor | null>(null)
  const receiptDenied = data?.write === false || (query.isError && cashErrorKey(query.error) === 'denied')
  useEffect(() => {
    if (receiptDenied) setEditor(current => current?.action === 'receipt' ? null : current)
  }, [receiptDenied])
  const [selectedId, setSelectedId] = useState('')
  const [status, setStatus] = useState('')
  const selected = data?.rows.find(row => row.id === selectedId)
  const start = (action: CashAction, selection?: FinanceCashRow) => {
    if (query.canUse()) { setEditor({ action, selection }); setStatus('') }
  }
  const update = (key: string, value: string) => {
    const next = new URLSearchParams(params)
    if (key !== 'page') next.delete('page')
    if (value) next.set(key, value); else next.delete(key)
    setSelectedId(''); setParams(next, { replace: true })
  }
  const count = Math.ceil((data?.total ?? 0) / FINANCE_CASH_PAGE_SIZE)
  const rowActions = area === 'accounts' || area === 'transactions' || area === 'receipts' || area === 'suppliers' || area === 'schedules' && data?.write
  const authorized = () => query.canUse() && Boolean(editor &&
    (editor.action === 'import' ? data?.reconcile : data?.write))
  // Called only for a saved command in the same team; the destination reads under its own admission.
  const finish = (id: string) => {
    const action = editor?.action
    setEditor(null)
    setSelectedId('')
    if (action === 'receipt') { void open(cashReceiptPath(id)); return }
    if (action === 'account') { void open(cashRecordPath('accounts', id)); return }
    if (action === 'entry' || action === 'transfer') { void open(cashRecordPath('transactions', id)); return }
    if (action === 'supplier') { void open(cashRecordPath('suppliers', id)); return }
    setStatus('saved')
    query.refetch()
  }
  const headerActions: PageHeaderAction[] = (model?.actions ?? []).map((a, index) => ({
    id: a.id, label: a.label, priority: 100 - index, primary: index === 0,
    onSelect: () => start(a.id as CashAction, account),
  }))
  if (area === 'accounts' && data) headerActions.push({
    id: 'bankConnections', label: t('bankSettings.tabs.banks'), priority: 82,
    onSelect: () => { if (query.canUse()) void open(financeSettingsPath('banks')) },
  })
  if (area === 'transactions' && data && !accountId) headerActions.push({
    id: 'templates', label: cashAreaLabel('templates', t), priority: 80,
    onSelect: () => { if (query.canUse()) void open(cashPagePath('templates')) },
  })
  if (recovery.data?.available) headerActions.push({
    id: 'operationLookup', label: t('cash.operationLookup'), priority: 25,
    onSelect: () => { if (recovery.canUse()) void open(cashRecoveryPath) },
  })
  if (accountModel?.management.length) {
    headerActions.push({ id: 'manageAccount', kind: 'menu', label: t('cash.manageAccount'), priority: 20,
      items: accountModel.management.map(action => ({ ...action, onSelect: () => start(action.id, account) })) })
  }
  return <div className="flex h-full min-h-0 min-w-0 flex-col" data-nessie-private>
    <FinanceFilterHeader tabs={area === 'suppliers' && !editor ? <SupplierTabs value="suppliers" /> : undefined}
      count={[search, since || until, categoryId, tagId, area === 'transactions' && schedule.success].filter(Boolean).length}
      onClear={() => {
        const next = new URLSearchParams(params)
        for (const key of ['search', 'since', 'until', 'categoryId', 'tagId', 'schedule', 'page']) next.delete(key)
        setSelectedId('')
        setParams(next, { replace: true })
      }} filters={editor ? null : <>
        {(accountId || area === 'transactions' || since || until) ? <div className="flex flex-wrap gap-3">
          <FormField label={t('cash.from')}><Input type="date" value={since} max={until || undefined}
            onChange={e => update('since', e.target.value)} /></FormField>
          <FormField label={t('cash.to')}><Input type="date" value={until} min={since || undefined}
            onChange={e => update('until', e.target.value)} /></FormField>
        </div> : null}
        {area !== 'reports' ? <Input type="search"
          aria-label={t('cash.search')} placeholder={t('cash.search')} maxLength={160}
          value={search} onChange={e => update('search', e.target.value)} /> : null}
        {area === 'transactions' ? <CashLabelFilters categoryId={categoryId} tagId={tagId} onChange={update} /> : null}
        {area === 'transactions' && schedule.success && <p>{t('menu.schedules')}: {schedule.data}</p>}
      </>}
      title={accountModel?.title ?? cashAreaLabel(area, t)} onBack={() => { void open(accountId ? cashPagePath('accounts') : '/finance') }}
      leading={accountId ? <Icon name="credits" size="lg" /> : undefined} wrapTitle actions={editor ? [] : headerActions} />
    <PageBody>
      {data && !editor && !accountId && (area === 'accounts' || area === 'transactions') &&
        <CashEffectProposals target={area} canUse={query.canUse} canApprove={data.write} onCompleted={query.refetch} />}
      {editor && (editor.action === 'receipt' ? !receiptDenied : !query.isError) ? <CashForm
        key={editor.action + (editor.selection?.id ?? '')} action={editor.action}
        selection={editor.selection} preferredCurrency={data?.preferredCurrency ?? null} canUse={authorized}
        onCancel={() => setEditor(null)} onSaved={finish} /> : null}
      {!editor && accountModel ? <>
        <CashFacts model={accountModel.facts} />
        {accountModel.links.map(link => <button key={link.id} type="button"
          className="admin-button admin-button-secondary admin-button-wrap min-h-11 self-start"
          onClick={() => { if (query.canUse()) void open(link.id) }}>{link.label}</button>)}
      </> : null}
      {query.isError ? <div><p role="alert">{t('cash.' + cashErrorKey(query.error))}</p>
        {cashErrorKey(query.error) === 'denied' && <FinanceAccessDoorway />}
        <button type="button" className="admin-button admin-button-secondary" onClick={query.refetch}>{t('cash.retry')}</button></div>
        : !data || !model ? <p role="status">{t('cash.loading')}</p> : !editor ? <>
          <FinanceDataTable model={model.table} onOpen={rowActions ? id => {
              if (!query.canUse()) return
              if (area === 'transactions' || accountId) void open(cashRecordPath('transactions', id))
              else if (area === 'accounts') void open(cashRecordPath('accounts', id))
              else if (area === 'receipts') void open(cashReceiptPath(id))
              else if (area === 'suppliers') void open(cashRecordPath('suppliers', id))
              else { setSelectedId(id); setStatus('') }
            } : undefined} />
          {selected ? <div className="grid justify-items-start gap-2"><strong>{selected.title}</strong>
            {area === 'schedules' && data.write && selected.nextDate ? <div className="flex flex-wrap gap-2">
              {(['postScheduled', 'stopSchedule'] as const).map(a => <button key={a} type="button" className="admin-button admin-button-secondary"
                onClick={() => start(a, selected)}>{t('cash.action.' + a)}</button>)}</div> : null}
          </div> : null}
        </> : null}
      {status ? <p role="status">{t('cash.' + status)}</p> : null}
    </PageBody>
    {!editor && data ? <PageFooter><PaginationFooter page={page - 1} pageSize={FINANCE_CASH_PAGE_SIZE}
      pageCount={count} label="" showPageSize={false} canNext={page < count} canPrevious={page > 1}
      onPageSizeChange={() => undefined} onPageChange={n => update('page', String(n + 1))} /></PageFooter> : null}
  </div>
}

export function CashWorkspace({ area, recordId }: { area: FinanceCashArea; recordId?: string }) {
  const { t } = useTranslation('finance')
  const open = useOpenRoute()
  if (!recordId && area === 'reports') return <CashReportsWorkspace />
  if (!recordId) return <CashInventory area={area} />
  const record = z.string().uuid().safeParse(recordId)
  if (record.success && area === 'suppliers') return <PayableWorkspace supplierId={record.data.toLowerCase()} />
  if (record.success && area === 'receipts') return <CashReceiptDetail key={record.data} id={record.data} />
  if (record.success && area === 'transactions') return <CashMovementDetail id={record.data} />
  if (record.success && area === 'accounts') return <CashInventory area={area} accountId={record.data} />
  return <>
    <ScreenHeader title={cashAreaLabel(area, t)} onBack={() => { void open(cashPagePath(area)) }} />
    <PageBody><p role="alert">{t('cash.recordMissing')}</p></PageBody>
  </>
}
