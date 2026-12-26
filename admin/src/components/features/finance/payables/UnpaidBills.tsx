import { useTranslation } from 'react-i18next'
import { FINANCE_PAYABLE_PAGE_SIZE } from '@nessie/schemas/finance-payables'
import { cashPagePath } from '../../../../facades/finance-cash/presentation'
import { useUnpaidBills } from '../../../../facades/finance-payables/api'
import { payableBalances, payableListTable, payablePath } from '../../../../facades/finance-payables/model'
import { useSearchParamPatch } from '../../../../hooks/useUrlParams'
import { useOpenRoute } from '../../../../navigation/useOpenRoute'
import { FormField } from '../../../shared/FormField'
import { Section } from '../../../shared/PageBody'
import { CashFacts } from '../cash/CashFacts'
import { FinanceDataTable } from '../FinanceDataTable'
import { FinanceInput } from '../FinanceDateInput'
import { FinanceFilterHeader } from '../FinanceFilterHeader'
import { FinanceInventoryScreen, FinancePagedFooter, parseFinancePage } from '../FinanceInventoryScreen'
import { FinanceReadState } from '../FinanceReadState'
import { SupplierTabs } from './SupplierTabs'
import { FinanceBusinessLine } from '../entities/FinanceBusinessLine'

export function UnpaidBills() {
  const { t, i18n } = useTranslation('finance')
  const [params, patchParams] = useSearchParamPatch(['page'])
  const open = useOpenRoute()
  const page = parseFinancePage(params.get('page'))
  const since = params.get('since') ?? '', until = params.get('until') ?? ''
  const query = useUnpaidBills(page, since, until)
  const data = query.data
  return <FinanceInventoryScreen
    header={<FinanceFilterHeader title={t('menu.suppliers')} onBack={() => { void open(cashPagePath('suppliers')) }}
      tabs={<SupplierTabs value="bills" />} count={Number(Boolean(since || until))}
      onClear={() => patchParams({ since: null, until: null, page: null })}
      filters={<fieldset className="finance-date-row"><legend>{t('payables.dueOn')}</legend>
        <FormField label={t('cash.from')}><FinanceInput type="date" value={since} max={until || undefined}
          onChange={event => patchParams({ since: event.target.value || null })} /></FormField>
        <FormField label={t('cash.to')}><FinanceInput type="date" value={until} min={since || undefined}
          onChange={event => patchParams({ until: event.target.value || null })} /></FormField>
      </fieldset>}
    />}
    footer={data ? <FinancePagedFooter hideWhenSingle page={data.page} pageSize={FINANCE_PAYABLE_PAGE_SIZE}
      total={data.count} onPageChange={next => patchParams({ page: String(next) })} /> : undefined}
  >
    <FinanceBusinessLine />
    {query.isError || !data ? <FinanceReadState
      error={query.isError ? query.error : undefined}
      retry={query.refetch} /> : <>
      {data.balances.length > 0 && <CashFacts model={{ id: 'balances', title: t('payables.outstanding'),
        facts: payableBalances(data.balances, i18n.language, t) }} />}
      <Section title={t('payables.unpaidBills')}>
        <FinanceDataTable model={payableListTable(data, i18n.language, t)} onOpen={id => {
          const bill = data.bills.find(item => item.id === id)
          if (bill && query.canUse()) void open(payablePath(bill.supplierId, id))
        }} />
      </Section>
    </>}
  </FinanceInventoryScreen>
}
