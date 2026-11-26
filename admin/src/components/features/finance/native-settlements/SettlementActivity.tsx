import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import type { FinanceNativeAllocationSource } from '@nessie/schemas'
import type { SettlementContext, SettlementSourceRead } from '../../../../facades/finance-native-settlements/contracts'
import type { useSettlementJournal } from '../../../../facades/finance-native-settlements/useSettlementJournal'
import { useFinancePageRead } from '../../../../facades/finance-page-read'
import { useSettlementBinding } from '../../../../facades/finance-native-settlements/provider'
import { readSettlementInvoice, snapshotOfPoint } from '../../../../facades/finance-native-settlements/boundary'
import { SettlementState } from './SettlementState'
import { useOpenRoute } from '../../../../navigation/useOpenRoute'
import { Section } from '../../../shared/PageBody'
import { DataTable } from '../../../shared/DataTable'
import { PaginationFooter } from '../../../shared/PaginationFooter'
import { SettlementActionForm } from './SettlementActionForm'

export const SettlementActivity = ({ context, source, current, journal, canUse }: {
  context: SettlementContext; source: FinanceNativeAllocationSource; current: SettlementSourceRead;
  journal: ReturnType<typeof useSettlementJournal>; canUse: () => boolean
}) => {
  const { t } = useTranslation('financeNativeSettlements'); const open = useOpenRoute()
  const [page, setPage] = useState(0)
  const [reversing, setReversing] = useState<string | null>(null)
  const allocation = current.allocations.find(item => item.value.id === reversing && !item.reversal)
  const count = Math.ceil(current.allocations.length / 25)
  return <>
    <Section title={t('allocations')}>
      <div data-nessie-private><DataTable expandable={false} label={t('allocations')} stackBelowSm
        rows={current.allocations.slice(page * 25, page * 25 + 25)} rowKey={row => row.value.id} empty={t('noAllocations')}
        columns={[
          { key: 'amount', header: t('fields.amount'), render: row => row.value.money.amount + ' ' + row.value.money.currency },
          { key: 'date', header: t('effectiveDate'), render: row => row.value.effectiveDate },
          { key: 'state', header: t('status'), render: row => row.reversal
            ? t('reversedOn', { date: row.reversal.value.effectiveDate }) : t('activeAllocation') },
          { key: 'actions', header: t('invoice'), render: row => <div className="flex flex-wrap gap-2">
            <button type="button" className="admin-button admin-button-secondary min-h-11" onClick={() => {
              if (canUse()) void open('/finance/live/invoices/' + encodeURIComponent(row.value.invoiceId))
            }}>{t('viewInvoice')}</button>
            {!row.reversal && context.effects === 'admitted' && context.actions.includes('allocation.reverse') ? <button type="button"
              className="admin-button admin-button-secondary min-h-11" disabled={!canUse()}
              onClick={() => setReversing(row.value.id)}>{t('actions.allocation.reverse')}</button> : null}
          </div> },
        ]} /></div>
      {count > 1 ? <PaginationFooter canNext={page + 1 < count} canPrevious={page > 0} label="" page={page}
        pageCount={count} pageSize={25} showPageSize={false} onPageSizeChange={() => undefined}
        onPageChange={setPage} /> : null}
      {allocation ? <ReversalReview key={allocation.value.id} context={context} current={current}
        source={source} allocation={allocation} journal={journal} canUse={canUse} /> : null}
    </Section>
    <RefundHistory current={current} />
  </>
}
const RefundHistory = ({ current }: { current: SettlementSourceRead }) => {
  const { t } = useTranslation('financeNativeSettlements'); const [page, setPage] = useState(0)
  const count = Math.ceil(current.refunds.length / 25)
  return <Section title={t('refunds')}>
    <p>{t('refundMeaning')}</p>
    <div data-nessie-private><DataTable expandable={false} label={t('refunds')} stackBelowSm
      rows={current.refunds.slice(page * 25, page * 25 + 25)} rowKey={row => row.value.id} empty={t('noRefunds')} columns={[
        { key: 'amount', header: t('fields.amount'), render: row => row.value.money.amount + ' ' + row.value.money.currency },
        { key: 'date', header: t('refundDate'), render: row => row.value.refundedDate },
        { key: 'evidence', header: t('fields.evidence'), render: row => row.value.evidence.reference },
      ]} /></div>
    {count > 1 ? <PaginationFooter canNext={page + 1 < count} canPrevious={page > 0} label="" page={page}
      pageCount={count} pageSize={25} showPageSize={false} onPageSizeChange={() => undefined}
      onPageChange={setPage} /> : null}
  </Section>
}

const ReversalReview = ({ context, current, source, allocation, journal, canUse }: {
  context: SettlementContext; current: SettlementSourceRead; source: FinanceNativeAllocationSource;
  allocation: SettlementSourceRead['allocations'][number]; journal: ReturnType<typeof useSettlementJournal>;
  canUse: () => boolean
}) => {
  const binding = useSettlementBinding()!
  const snapshot = snapshotOfPoint(current.coverage.point)
  const invoiceId = allocation.value.invoiceId
  const invoice = useFinancePageRead(['native-reversal-invoice', snapshot, invoiceId], async () =>
    readSettlementInvoice(await binding.adapter.getInvoiceBalance({ snapshot, invoiceId }),
      context, invoiceId, current), canUse())
  if (invoice.isError) return <SettlementState state="source" retry={invoice.refetch} />
  if (!invoice.data) return <SettlementState state="pending" />
  return <SettlementActionForm mode="allocation.reverse" context={context} current={current} source={source}
    allocationId={allocation.value.id} journal={journal} canUse={() => canUse() && invoice.canUse()}
    destinationLabel={invoice.data.document.value.number + ' · ' + allocation.value.money.amount
      + ' ' + allocation.value.money.currency + ' · ' + allocation.value.effectiveDate} />
}
