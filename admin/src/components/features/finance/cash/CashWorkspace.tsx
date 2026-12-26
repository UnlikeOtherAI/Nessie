import { useLocation } from 'react-router-dom'
import { z } from 'zod'
import { useTranslation } from 'react-i18next'
import { FINANCE_CASH_PAGE_SIZE, type FinanceCashArea } from '@nessie/schemas/finance-cash'
import { cashErrorKey, useCashPage } from '../../../../facades/finance-cash/api'
import {
  cashAccountModel, cashAreaLabel, cashEditorPath, cashPagePath, cashRecordPath, cashWorkspaceModel,
} from '../../../../facades/finance-cash/presentation'
import { cashReceiptPath } from '../../../../facades/finance-cash/receipts'
import { useSearchParamPatch } from '../../../../hooks/useUrlParams'
import { financeSettingsPath } from '../../../../navigation/finance-settings-paths'
import { useMobileLayout } from '../../../../navigation/mobile-shell'
import { useOpenRoute } from '../../../../navigation/useOpenRoute'
import { Icon } from '../../../primitives/icons'
import { Notice } from '../../../primitives/Notice'
import { TabBar } from '../../../primitives/TabBar'
import { Input } from '../../../shared/FormControls'
import { PageBody } from '../../../shared/PageBody'
import type { PageHeaderAction } from '../../../shared/ResponsivePageHeader'
import { ScreenHeader } from '../../../shared/ScreenHeader'
import { BankFeedback } from '../bank/BankFeedback'
import { usePendingReceiptReviews } from '../employee/useEmployeeFinance'
import { FinanceDataTable } from '../FinanceDataTable'
import { FinanceFilterHeader } from '../FinanceFilterHeader'
import { FinanceInventoryScreen, FinancePagedFooter, parseFinancePage } from '../FinanceInventoryScreen'
import { FinanceAccessDoorway } from '../FinanceTeamAccess'
import { PayableWorkspace } from '../payables/PayableWorkspace'
import { SupplierTabs } from '../payables/SupplierTabs'
import { CashEffectProposals } from './CashEffectProposals'
import { CashFacts } from './CashFacts'
import { CashLabelFilters } from './CashLabelFilters'
import { CashListPeriod } from './CashListPeriod'
import { CashMovementDetail } from './CashMovementDetail'
import { CashReceiptDetail } from './CashReceiptDetail'
import { CashReportsWorkspace } from './CashReportsWorkspace'
import { FinanceBusinessLine } from '../entities/FinanceBusinessLine'

function CashInventory({ area, accountId }: { area: FinanceCashArea; accountId?: string }) {
  const { t, i18n } = useTranslation('finance')
  const [params, patchParams] = useSearchParamPatch(['page'])
  const page = parseFinancePage(params.get('page'))
  const search = params.get('search') ?? ''
  const since = params.get('since') ?? '', until = params.get('until') ?? ''
  const categoryId = area === 'transactions' ? params.get('categoryId')?.toLowerCase() ?? '' : ''
  const tagId = area === 'transactions' ? params.get('tagId')?.toLowerCase() ?? '' : ''
  const schedule = z.string().uuid().safeParse(params.get('schedule'))
  const { state, search: locationSearch } = useLocation()
  const status = z.enum(['unposted', 'posted', 'voided', 'all']).safeParse(params.get('status')).data
  const query = useCashPage(accountId ? 'transactions' : area, page, search, {
    ...(area === 'receipts' && status !== 'all' && { receiptStatus: status ?? 'auto' }),
    ...(categoryId && { categoryId }), ...(tagId && { tagId }),
    ...(since && { since }), ...(until && { until }), ...(accountId && { accountId }),
    ...(area === 'transactions' && schedule.success && { scheduleId: schedule.data, includeScheduleName: 'true' }),
  })
  const open = useOpenRoute()
  const data = query.data
  const mobile = useMobileLayout()
  const receiptStatus = status ?? data?.selectedReceiptStatus ?? 'all'
  const filterReceipts = mobile && area === 'receipts'
  const statusFilter = area === 'receipts' && <TabBar role="radiogroup" touchTarget ariaLabel={t('cash.status')}
    value={receiptStatus} onChange={value => update('status', value)}
    items={(['unposted', 'posted', 'voided', 'all'] as const).map(value => ({
      value, label: t(value === 'all' ? 'cashReports.allEntries' : 'cash.' + value),
    }))} />
  const pendingReviews = usePendingReceiptReviews(area === 'receipts' && Boolean(data?.write))
  const model = data && cashWorkspaceModel(data, i18n.language, t)
  const account = data?.selectedAccount
  const accountModel = account && cashAccountModel(account, Boolean(data?.write), i18n.language, t, until || undefined)
  const start = (action: string) => {
    const owner = accountId ? cashRecordPath('accounts', accountId) : cashPagePath(area)
    if (query.canUse()) void open(cashEditorPath(owner, action, locationSearch))
  }
  const update = (key: string, value: string) => patchParams({ [key]: value || null })
  const rowActions = ['accounts', 'transactions', 'receipts', 'suppliers'].includes(area)
  const headerActions: PageHeaderAction[] = (model?.actions ?? []).map((a, index) => ({
    id: a.id, label: a.label, priority: 100 - index, primary: index === 0, onSelect: () => start(a.id),
    icon: mobile && index === 0 ? 'plus' : undefined,
    collapse: filterReceipts && index === 0 ? 'never' : 'auto',
  }))
  if (area === 'accounts' && data) headerActions.push({
    id: 'bankConnections', label: t('bankSettings.tabs.banks'), priority: 82,
    onSelect: () => { if (query.canUse()) void open(financeSettingsPath('banks')) },
  })
  if (area === 'receipts' && data?.write) headerActions.push({
    id: 'employee-review',
    label: pendingReviews.data === undefined ? t('employee.queue')
      : `${t('employee.queue')} (${pendingReviews.data.toLocaleString(i18n.language)})`,
    priority: 70, onSelect: () => { if (query.canUse()) void open('/finance/live/cash/receipts?tab=review') },
  })
  if (area === 'transactions' && data && !accountId) headerActions.push(
    { id: 'templates', label: cashAreaLabel('templates', t), priority: 80,
      onSelect: () => { if (query.canUse()) void open(cashPagePath('templates')) } },
    { id: 'schedules', label: cashAreaLabel('schedules', t), priority: 79,
      onSelect: () => { if (query.canUse()) void open(cashPagePath('schedules')) } },
  )
  if (accountModel?.management.length) {
    headerActions.push({ id: 'manageAccount', kind: 'menu', label: t('cash.manageAccount'), priority: 20,
      items: accountModel.management.map(action => ({ ...action, onSelect: () => start(action.id) })) })
  }
  return <FinanceInventoryScreen
    header={<FinanceFilterHeader
      tabs={area === 'suppliers' ? <SupplierTabs value="suppliers" /> : undefined}
      count={[search, since || until, categoryId, tagId, area === 'transactions' && schedule.success,
        filterReceipts && receiptStatus !== 'all'].filter(Boolean).length}
      onClear={() => patchParams({
        search: null, since: null, until: null, categoryId: null, tagId: null, schedule: null, page: null,
        ...(filterReceipts && { status: 'all' }),
      })}
      filters={<>
        {filterReceipts && statusFilter}
        {(accountId || area === 'transactions' || since || until) ? <CashListPeriod key={since + until} since={since} until={until}
          onApply={(from, to) => patchParams({ since: from || null, until: to || null })} /> : null}
        {area !== 'reports' ? <Input type="search" aria-label={t('cash.search')} placeholder={t('cash.search')}
          maxLength={160} value={search} onChange={e => update('search', e.target.value)} /> : null}
        {area === 'transactions' ? <CashLabelFilters categoryId={categoryId} tagId={tagId} onChange={update} /> : null}
        {area === 'transactions' && schedule.success && data?.scheduleName && <p>{t('menu.schedules')}: {data.scheduleName}</p>}
      </>}
      title={accountModel?.title ?? cashAreaLabel(area, t)}
      onBack={() => { void open(accountId ? cashPagePath('accounts') : '/finance') }}
      leading={accountId ? <Icon name="credits" size="lg" /> : undefined} wrapTitle actions={headerActions}
    />}
    footer={data ? <FinancePagedFooter page={page} pageSize={FINANCE_CASH_PAGE_SIZE} total={data.total}
      onPageChange={next => patchParams({ page: String(next) })} /> : undefined}
  >
    <FinanceBusinessLine />
    {state?.cashSaved && <Notice role="status" tone="success">{t('cash.saved')}</Notice>}
    {filterReceipts ? receiptStatus !== 'all' && <p className="text-sm text-[color:var(--tx2)]">
      {t('cash.status')} · {t('cash.' + receiptStatus)}
    </p> : statusFilter}
    {query.isError && cashErrorKey(query.error) === 'denied' && <FinanceAccessDoorway />}
    {(query.isError || !data) && <BankFeedback error={query.error} retry={query.refetch} />}
    {data && !accountId && (area === 'accounts' || area === 'transactions') &&
      <CashEffectProposals target={area} canUse={query.canUse} canApprove={data.write} onCompleted={query.refetch} />}
    {accountModel ? <>
      <CashFacts model={accountModel.facts} />
      {accountModel.links.map(link => <button key={link.id} type="button"
        className="admin-button admin-button-secondary admin-button-wrap min-h-11 self-start"
        onClick={() => { if (query.canUse()) void open(link.id) }}>{link.label}</button>)}
    </> : null}
    {model && <FinanceDataTable model={model.table} onOpen={rowActions ? id => {
      if (!query.canUse()) return
      if (area === 'transactions' || accountId) void open(cashRecordPath('transactions', id))
      else if (area === 'accounts') void open(cashRecordPath('accounts', id))
      else if (area === 'receipts') void open(cashReceiptPath(id))
      else if (area === 'suppliers') void open(cashRecordPath('suppliers', id))
    } : undefined} />}
  </FinanceInventoryScreen>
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
