import { FinanceInput } from '../FinanceDateInput'
import { useSearchParams } from 'react-router-dom'
import { useTranslation } from 'react-i18next'
import { FINANCE_PAYABLE_PAGE_SIZE } from '@nessie/schemas/finance-payables'
import { cashErrorKey } from '../../../../facades/finance-cash/api'
import { cashPagePath } from '../../../../facades/finance-cash/presentation'
import { useUnpaidBills } from '../../../../facades/finance-payables/api'
import { payableBalances, payableListTable, payablePath } from '../../../../facades/finance-payables/model'
import { useOpenRoute } from '../../../../navigation/useOpenRoute'
import { FormField } from '../../../shared/FormField'
import { PageBody, PageFooter, Section } from '../../../shared/PageBody'
import { PaginationFooter } from '../../../shared/PaginationFooter'
import { CashFacts } from '../cash/CashFacts'
import { FinanceDataTable } from '../FinanceDataTable'
import { FinanceFilterHeader } from '../FinanceFilterHeader'
import { SupplierTabs } from './SupplierTabs'

export function UnpaidBills() {
  const { t, i18n } = useTranslation('finance')
  const [params, setParams] = useSearchParams()
  const open = useOpenRoute()
  const rawPage = Number(params.get('page'))
  const page = Number.isInteger(rawPage) && rawPage >= 1 && rawPage <= 1000000 ? rawPage : 1
  const since = params.get('since') ?? '', until = params.get('until') ?? ''
  const query = useUnpaidBills(page, since, until)
  const data = query.data
  const update = (key: string, value: string) => {
    const next = new URLSearchParams(params)
    next.delete('page')
    if (value) next.set(key, value)
    else next.delete(key)
    setParams(next, { replace: true })
  }
  const pageCount = Math.max(1, Math.ceil((data?.count ?? 0) / FINANCE_PAYABLE_PAGE_SIZE))
  return <div className="flex h-full min-h-0 min-w-0 flex-col" data-nessie-private>
    <FinanceFilterHeader title={t('menu.suppliers')} onBack={() => { void open(cashPagePath('suppliers')) }}
      tabs={<SupplierTabs value="bills" />} count={Number(Boolean(since || until))}
      onClear={() => setParams({}, { replace: true })} filters={
        <fieldset className="flex flex-wrap gap-3"><legend>{t('payables.dueOn')}</legend>
          <FormField label={t('cash.from')}><FinanceInput type="date" value={since} max={until || undefined}
            onChange={event => update('since', event.target.value)} /></FormField>
          <FormField label={t('cash.to')}><FinanceInput type="date" value={until} min={since || undefined}
            onChange={event => update('until', event.target.value)} /></FormField>
        </fieldset>} />
    <PageBody>
      {query.isError ? <div><p role="alert">{t('cash.' + cashErrorKey(query.error))}</p>
        <button type="button" className="admin-button admin-button-secondary" onClick={query.refetch}>{t('cash.retry')}</button>
      </div> : !data ? <p role="status">{t('cash.loading')}</p> : <>
        {data.balances.length > 0 && <CashFacts model={{ id: 'balances', title: t('payables.outstanding'),
          facts: payableBalances(data.balances, i18n.language, t) }} />}
        <Section title={t('payables.unpaidBills')}>
          <FinanceDataTable model={payableListTable(data, i18n.language, t)} onOpen={id => {
            const bill = data.bills.find(item => item.id === id)
            if (bill && query.canUse()) void open(payablePath(bill.supplierId, id))
          }} />
        </Section>
      </>}
    </PageBody>
    {data && pageCount > 1 && <PageFooter><PaginationFooter label="" page={data.page - 1} pageCount={pageCount}
      pageSize={FINANCE_PAYABLE_PAGE_SIZE} showPageSize={false} onPageSizeChange={() => undefined}
      canNext={data.page < pageCount} canPrevious={data.page > 1}
      onPageChange={next => update('page', String(next + 1))} /></PageFooter>}
  </div>
}
