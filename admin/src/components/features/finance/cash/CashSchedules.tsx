import { useLocation } from 'react-router-dom'
import { useTranslation } from 'react-i18next'
import { z } from 'zod'
import { FINANCE_CASH_PAGE_SIZE } from '@nessie/schemas/finance-cash'
import { useCashPage } from '../../../../facades/finance-cash/api'
import { cashAreaLabel, cashEditorPath } from '../../../../facades/finance-cash/presentation'
import { cashSchedulePath, scheduleDetailModel, scheduleInventoryModel } from '../../../../facades/finance-cash/schedule-presentation'
import { useSearchParamPatch } from '../../../../hooks/useUrlParams'
import { useOpenRoute } from '../../../../navigation/useOpenRoute'
import { Notice } from '../../../primitives/Notice'
import { Input } from '../../../shared/FormControls'
import { Section } from '../../../shared/PageBody'
import { BankFeedback } from '../bank/BankFeedback'
import { FinanceFacts } from '../FinanceCatalogue'
import { FinanceDataTable } from '../FinanceDataTable'
import { FinanceFilterHeader } from '../FinanceFilterHeader'
import { FinanceInventoryScreen, FinancePagedFooter, parseFinancePage } from '../FinanceInventoryScreen'
import { CashScheduleProposals } from './CashScheduleProposals'
import { FinanceBusinessLine } from '../entities/FinanceBusinessLine'

const id = z.string().uuid()

export function CashSchedules({ recordId }: { recordId?: string }) {
  const { t, i18n } = useTranslation('finance')
  const [params, patchParams] = useSearchParamPatch(['page'])
  const location = useLocation()
  const open = useOpenRoute()
  const page = parseFinancePage(params.get('page'))
  const search = recordId ? '' : (params.get('search') ?? '').slice(0, 160)
  const accountId = id.safeParse(params.get('account')).data
  const proposalId = id.safeParse(params.get('proposal')).data?.toLowerCase()
  const valid = !recordId || id.safeParse(recordId).success
  const query = useCashPage('schedules', page, search, recordId ? { scheduleId: recordId } : accountId ? { accountId } : {}, valid)
  const data = query.data
  const inventory = data && !recordId
    ? scheduleInventoryModel(data, i18n.language, t, Boolean(search || accountId))
    : null
  const detail = data && recordId ? scheduleDetailModel(data, i18n.language, t) : null
  const authorise = () => query.canUse() && data?.write === true
  const total = data?.scheduleHistory?.total ?? data?.total ?? 0
  const actions = detail?.actions ?? inventory?.actions ?? []
  const openTransaction = (date: string) => {
    const path = detail?.transactionPaths[date]
    if (path && query.canUse()) void open(path)
  }
  return <FinanceInventoryScreen
    dataAttr={{ 'data-finance-live': 'cash-schedules' }}
    bodyClassName="[overflow-wrap:anywhere]"
    header={<FinanceFilterHeader
      count={[search, accountId].filter(Boolean).length}
      onClear={() => patchParams({ search: null, account: null, page: null })}
      filters={!recordId ? <>
        {accountId && data?.selectedAccount && <p>{t('cash.account')}: {data.selectedAccount.title}</p>}
        <Input type="search" aria-label={t('cash.search')} placeholder={t('cash.search')} value={search}
          maxLength={160} onChange={e => patchParams({ search: e.target.value || null })} />
      </> : null}
      title={cashAreaLabel('schedules', t)}
      onBack={() => { void open(recordId ? cashSchedulePath() : '/finance') }}
      actions={actions.map((option, index) => ({
        id: option.id, label: option.label, priority: 100 - index, primary: index === 0,
        icon: !recordId && index === 0 ? 'plus' : undefined,
        onSelect: () => {
          if (authorise()) void open(cashEditorPath(cashSchedulePath(recordId), option.id, location.search))
        },
      }))}
    />}
    footer={<FinancePagedFooter hideWhenSingle page={page} pageSize={FINANCE_CASH_PAGE_SIZE} total={total}
      onPageChange={next => patchParams({ page: String(next) })} />}
  >
    <FinanceBusinessLine />
    {location.state?.cashSaved && <Notice role="status" tone="success">{t('cash.saved')}</Notice>}
    {!valid ? <p role="alert">{t('cash.schedule.notFound')}</p>
      : !data || query.isError ? <BankFeedback error={query.error} retry={query.refetch} />
        : inventory ? <FinanceDataTable model={inventory.table} onOpen={scheduleId => {
          if (query.canUse()) void open(cashSchedulePath(scheduleId))
        }} /> : detail ? <>
          {detail.row.schedule ? <CashScheduleProposals key={detail.row.id} scheduleId={detail.row.id}
            proposalId={proposalId} revision={detail.row.schedule.revision} onDecided={query.refetch}
            canPost={detail.actions.some(action => action.id === 'postScheduled')} /> : null}
          <Section title={detail.facts.title}><FinanceFacts group={detail.facts} /></Section>
          <Section title={detail.history.title}>
            <FinanceDataTable model={detail.history} onOpen={openTransaction}
              canOpen={date => Boolean(detail.transactionPaths[date])} />
          </Section>
        </> : <p role="alert">{t('cash.schedule.notFound')}</p>}
  </FinanceInventoryScreen>
}
