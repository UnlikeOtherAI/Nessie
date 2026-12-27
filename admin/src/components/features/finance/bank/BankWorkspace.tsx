import { useSearchParams } from 'react-router-dom'
import { useTranslation } from 'react-i18next'
import { z } from 'zod'
import { FINANCE_CASH_PAGE_SIZE } from '@nessie/schemas/finance-cash'
import { useCashPage } from '../../../../facades/finance-cash/api'
import { bankListPath, bankRecordPath, bankTabs, bankWorkspaceModel } from '../../../../facades/finance-cash/bank-model'
import { cashRecordPath } from '../../../../facades/finance-cash/presentation'
import { financeSettingsPath } from '../../../../navigation/finance-settings-paths'
import { useOpenRoute } from '../../../../navigation/useOpenRoute'
import { useTabParam } from '../../../../navigation/useTabParam'
import { Icon } from '../../../primitives/icons'
import { Input } from '../../../shared/FormControls'
import { FinanceDataTable } from '../FinanceDataTable'
import { useFinancePageActions } from '../useFinancePageActions'
import { FinanceFilterHeader } from '../FinanceFilterHeader'
import { FinanceInventoryScreen, FinancePagedFooter, parseFinancePage } from '../FinanceInventoryScreen'
import { FinanceViewTabs } from '../FinanceViewTabs'
import { BankFeedback } from './BankFeedback'
import { BankLineDetails } from './BankLineDetails'
import { BankStatementDetails } from './BankStatementDetails'
import { BankStatementImport } from './BankStatementImport'
import { BankStatementProposals } from './BankStatementProposals'
import { FinanceBusinessLine } from '../entities/FinanceBusinessLine'

export function BankWorkspace({ recordId }: { recordId?: string }) {
  const { t, i18n } = useTranslation('finance')
  const open = useOpenRoute()
  const [params] = useSearchParams()
  const [tab, setTab, , updateSearch] = useTabParam('tab', bankTabs, 'unmatched', {
    clears: ['page', 'search', 'statement', 'proposal'],
  })
  const page = parseFinancePage(params.get('page'))
  const search = params.get('search') ?? ''
  const startImport = recordId === 'import'
  const accountId = z.string().uuid().safeParse(params.get('account')).data
  const invalidAccount = params.has('account') && !accountId
  const statementId = tab !== 'statements' ? z.string().uuid().safeParse(params.get('statement')).data : undefined
  const proposalId = z.string().uuid().safeParse(params.get('proposal')).data?.toLowerCase()
  const query = useCashPage('reconciliation', page, search, {
    statementView: tab,
    ...(statementId ? { statementId } : {}),
    ...(accountId ? { accountId } : {}),
  }, !invalidAccount && (!recordId || startImport))
  const valid = z.string().uuid().safeParse(recordId).success
  const data = query.data
  const model = data && bankWorkspaceModel(data, tab, i18n.language, t)
  const canWrite = () => Boolean(data?.reconcile && query.canUse())
  const canImport = () => Boolean(data?.reconcile && !data.selectedAccount?.archived && query.canUse())
  const back = () => {
    void open(recordId ? bankListPath(tab, accountId) : accountId ? cashRecordPath('accounts', accountId) : '/finance')
  }
  const actions = useFinancePageActions(!recordId && model ? [
    ...(!data?.selectedAccount?.archived ? model.actions.map(action => ({
      ...action, primary: true, priority: 100,
      onSelect: () => { if (canImport()) void open(bankRecordPath('import', tab, accountId)) },
    })) : []), {
      id: 'bankConnections', label: t('bankSettings.tabs.banks'), priority: 80,
      onSelect: () => { if (query.canUse()) void open(financeSettingsPath('banks')) },
    },
  ] : [])
  if (recordId && valid && !invalidAccount) return tab === 'statements'
    ? <BankStatementDetails key={recordId} id={recordId} accountId={accountId} proposalId={proposalId} />
    : <BankLineDetails key={recordId} id={recordId} tab={tab} accountId={accountId} proposalId={proposalId} />

  const update = (key: string, value: string) => updateSearch(next => {
    if (key !== 'page') next.delete('page')
    if (value) next.set(key, value)
    else next.delete(key)
  })

  return <FinanceInventoryScreen
    header={<FinanceFilterHeader
      count={[search, statementId, accountId].filter(Boolean).length}
      onClear={() => updateSearch(next => { for (const key of ['page', 'search', 'statement', 'account']) next.delete(key) })}
      filters={!invalidAccount && !recordId ? <>
        {statementId ? <button type="button" className="admin-button admin-button-secondary justify-self-start"
          onClick={() => update('statement', '')}>{t('bank.showAllLines')}</button> : null}
        <Input type="search" aria-label={t('cash.search')} placeholder={t('cash.search')}
          value={search} onChange={event => update('search', event.target.value)} />
        {accountId && data?.selectedAccount && <p>{t('cash.account')}: {data.selectedAccount.title}</p>}
      </> : null}
      title={t(startImport ? 'cash.action.import' : 'cash.reconciliation')}
      subtitle={startImport ? undefined : data?.selectedAccount?.title}
      leading={<Icon name="credits" size="lg" />} onBack={back}
      actions={actions} wrapTitle
    />}
    footer={!recordId && data ? <FinancePagedFooter page={page} pageSize={FINANCE_CASH_PAGE_SIZE}
      total={data.total} onPageChange={value => update('page', value === 1 ? '' : String(value))} /> : undefined}
  >
    <FinanceBusinessLine />
    {invalidAccount || (recordId && !startImport) ? <p role="alert">{t('bank.missing')}</p>
      : startImport ? <>
        {query.isError ? <BankFeedback error={query.error} retry={query.refetch} />
          : !data ? <BankFeedback /> : !data.reconcile ? <p role="status">{t('cash.denied')}</p>
            : data.selectedAccount?.archived ? <p role="status">{t('cash.accountArchived')}</p> : null}
        <BankStatementImport key={accountId ?? ''} binding={data} canUse={canImport} accountId={accountId}
          onOpen={id => { void open(bankRecordPath(id, 'statements', accountId), { replace: true }) }} />
      </> : <FinanceViewTabs label={t('cash.reconciliation')} value={tab} onChange={setTab}
        items={bankTabs.map(value => ({ value, label: t('bank.' + value) }))}>
        <BankStatementProposals accountId={accountId} proposalId={proposalId}
          canDecide={canWrite} onCompleted={query.refetch}
          onOpenStatement={id => { if (query.canUse()) void open(bankRecordPath(id, 'statements', accountId)) }} />
        {model ? <FinanceDataTable model={model.table} onOpen={id => {
          if (query.canUse()) void open(bankRecordPath(id, tab, accountId))
        }} /> : <BankFeedback error={query.isError ? query.error : undefined} retry={query.refetch} />}
      </FinanceViewTabs>}
  </FinanceInventoryScreen>
}
