import { FinanceFilterHeader } from '../FinanceFilterHeader'
import { useSearchParams } from 'react-router-dom'
import { useTranslation } from 'react-i18next'
import { z } from 'zod'
import { useCashPage } from '../../../../facades/finance-cash/api'
import { bankListPath, bankRecordPath, bankTabs, bankWorkspaceModel } from '../../../../facades/finance-cash/bank-model'
import { financeSettingsPath } from '../../../../navigation/finance-settings-paths'
import { cashRecordPath } from '../../../../facades/finance-cash/presentation'
import { useOpenRoute } from '../../../../navigation/useOpenRoute'
import { useTabParam } from '../../../../navigation/useTabParam'
import { TabBar } from '../../../primitives/TabBar'
import { Icon } from '../../../primitives/icons'
import { Input } from '../../../shared/FormControls'
import { PageBody, PageFooter } from '../../../shared/PageBody'
import { FinanceDataTable } from '../FinanceDataTable'
import { BankFeedback } from './BankFeedback'
import { BankLineDetails } from './BankLineDetails'
import { BankPager, bankPageNumber } from './BankPager'
import { BankStatementDetails } from './BankStatementDetails'
import { BankStatementImport } from './BankStatementImport'
import { BankStatementProposals } from './BankStatementProposals'

export function BankWorkspace({ recordId }: { recordId?: string }) {
  const { t, i18n } = useTranslation('finance')
  const open = useOpenRoute()
  const [params] = useSearchParams()
  const [tab, setTab, , updateSearch] = useTabParam('tab', bankTabs, 'unmatched', {
    clears: ['page', 'search', 'statement', 'proposal'],
  })
  const page = bankPageNumber(params.get('page'))
  const search = params.get('search') ?? ''
  const startImport = recordId === 'import'
  const account = z.string().uuid().safeParse(params.get('account'))
  const accountId = account.success ? account.data : undefined
  const invalidAccount = params.has('account') && !accountId
  const filter = z.string().uuid().safeParse(params.get('statement'))
  const statementId = tab !== 'statements' && filter.success ? filter.data : undefined
  const proposal = z.string().uuid().safeParse(params.get('proposal'))
  const proposalId = proposal.success ? proposal.data.toLowerCase() : undefined
  const query = useCashPage('reconciliation', page, search, { statementView: tab,
    ...(statementId ? { statementId } : {}), ...(accountId ? { accountId } : {}),
  }, !invalidAccount && (!recordId || startImport))
  const valid = z.string().uuid().safeParse(recordId).success
  const data = query.data
  const model = data && bankWorkspaceModel(data, tab, i18n.language, t)
  const canWrite = () => Boolean(data?.reconcile && query.canUse())
  const canImport = () => Boolean(data?.reconcile && !data.selectedAccount?.archived && query.canUse())
  const back = () => { void open(recordId ? bankListPath(tab, accountId)
    : accountId ? cashRecordPath('accounts', accountId) : '/finance') }
  if (recordId && valid && !invalidAccount) return tab === 'statements'
    ? <BankStatementDetails key={recordId} id={recordId} accountId={accountId} proposalId={proposalId} />
    : <BankLineDetails key={recordId} id={recordId} tab={tab} accountId={accountId} proposalId={proposalId} />

  const update = (key: string, value: string) => updateSearch(params => {
    if (key !== 'page') params.delete('page')
    if (value) params.set(key, value)
    else params.delete(key)
  })

  return <div className="flex h-full min-h-0 min-w-0 flex-col" data-nessie-private>
    <FinanceFilterHeader count={[search, statementId, accountId, tab !== 'unmatched'].filter(Boolean).length}
      onClear={() => updateSearch(next => {
        for (const key of ['page', 'search', 'statement', 'account', 'tab']) next.delete(key)
      })} filters={!invalidAccount && !recordId ? <>
        <TabBar role="radiogroup" ariaLabel={t('cash.reconciliation')} touchTarget
          value={tab} onChange={setTab} items={bankTabs.map(value => ({ value, label: t('bank.' + value) }))} />
        {statementId ? <button type="button" className="admin-button admin-button-secondary justify-self-start"
          onClick={() => update('statement', '')}>{t('bank.showAllLines')}</button> : null}
        <Input type="search" aria-label={t('cash.search')} placeholder={t('cash.search')}
          value={search} onChange={event => update('search', event.target.value)} />
        {accountId && <p>{t('cash.account')}: {data?.selectedAccount?.title ?? accountId}</p>}
      </> : null}
      title={t(startImport ? 'cash.action.import' : 'cash.reconciliation')}
      subtitle={startImport ? undefined : data?.selectedAccount?.title} leading={<Icon name="credits" size="lg" />} onBack={back}
      actions={!recordId && model ? [...(!data?.selectedAccount?.archived ? model.actions.map(action => ({
        ...action, primary: true, priority: 100,
        onSelect: () => { if (canImport()) void open(bankRecordPath('import', tab, accountId)) },
      })) : []), { id: 'bankConnections', label: t('bankSettings.tabs.banks'), priority: 80,
        onSelect: () => { if (query.canUse()) void open(financeSettingsPath('banks')) },
      }] : []} />
    <PageBody>
      {invalidAccount || recordId && !startImport ? <p role="alert">{t('bank.missing')}</p>
        : startImport ? <>
          {query.isError ? <BankFeedback error={query.error} retry={query.refetch} />
            : !data ? <BankFeedback /> : !data.reconcile ? <p role="status">{t('cash.denied')}</p>
            : data.selectedAccount?.archived ? <p role="status">{t('cash.accountArchived')}</p> : null}
          <BankStatementImport key={accountId ?? ''} binding={data} canUse={canImport} accountId={accountId}
            onOpen={id => { void open(bankRecordPath(id, 'statements', accountId), { replace: true }) }} />
        </> : <>
          <BankStatementProposals accountId={accountId} proposalId={proposalId}
            canDecide={canWrite} onCompleted={query.refetch}
            onOpenStatement={id => { if (query.canUse()) void open(bankRecordPath(id, 'statements', accountId)) }} />
          {model ? <FinanceDataTable model={model.table} onOpen={id => {
            if (query.canUse()) void open(bankRecordPath(id, tab, accountId))
          }} /> : <BankFeedback error={query.isError ? query.error : undefined} retry={query.refetch} />}
        </>}
    </PageBody>
    {!recordId && data ? <PageFooter><BankPager page={page} total={data.total}
      onChange={value => update('page', value === 1 ? '' : String(value))} /></PageFooter> : null}
  </div>
}
