import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import type { FinanceNativeAllocationSource } from '@nessie/schemas'
import type { SettlementContext, SettlementSourceRead } from '../../../../facades/finance-native-settlements/contracts'
import type { useSettlementJournal } from '../../../../facades/finance-native-settlements/useSettlementJournal'
import { useFinancePageRead } from '../../../../facades/finance-page-read'
import { useSettlementBinding } from '../../../../facades/finance-native-settlements/provider'
import { readSettlementInvoice, snapshotOfPoint } from '../../../../facades/finance-native-settlements/boundary'
import { SettlementState } from './SettlementSections'
import { useOpenRoute } from '../../../../navigation/useOpenRoute'
import { Section } from '../../../shared/PageBody'
import { FinanceDataTable } from '../FinanceDataTable'
import { settlementActivityPresentation } from '../../../../facades/finance-native-settlements/presentation'
import { PaginationFooter } from '../../../shared/PaginationFooter'
import { SettlementActionForm } from './SettlementActionForm'

export const SettlementActivity = ({ context, source, current, journal, canUse }: {
  context: SettlementContext; source: FinanceNativeAllocationSource; current: SettlementSourceRead;
  journal: ReturnType<typeof useSettlementJournal>; canUse: () => boolean
}) => {
  const { t, i18n } = useTranslation('financeNativeSettlements'); const open = useOpenRoute()
  const [page, setPage] = useState(0)
  const [refundPage, setRefundPage] = useState(0)
  const [reversing, setReversing] = useState<string | null>(null)
  const allocation = current.allocations.find(item => item.value.id === reversing && !item.reversal)
  const model = settlementActivityPresentation(current, page, refundPage,
    context.effects === 'admitted' && context.actions.includes('allocation.reverse'), canUse(), i18n.language, t)
  const { allocations, refunds } = model
  return <>
    <Section title={allocations.table.title}>
      <div data-nessie-private><FinanceDataTable model={allocations.table} expandable={false}
        renderCell={(row, column) => {
        if (column !== 'actions') return undefined
        const actions = allocations.actions.find(item => item.id === row.id)
        return actions ? <div className="flex flex-wrap gap-2">
          <button type="button" className="admin-button admin-button-secondary min-h-11" onClick={() => {
            if (canUse()) void open(actions.invoice.path)
          }}>{actions.invoice.label}</button>
          {actions.reverse ? <button type="button" className="admin-button admin-button-secondary min-h-11"
            disabled={actions.reverse.disabled} onClick={() => setReversing(row.id)}>
            {actions.reverse.label}</button> : null}
        </div> : undefined
      }} /></div>
      {allocations.pagination.pageCount > 1 ? <PaginationFooter {...allocations.pagination} label=""
        showPageSize={false} onPageSizeChange={() => undefined} onPageChange={setPage} /> : null}
      {allocation ? <ReversalReview key={allocation.value.id} context={context} current={current}
        source={source} allocation={allocation} journal={journal} canUse={canUse} /> : null}
    </Section>
    <Section title={refunds.table.title}>
      <p>{refunds.meaning}</p>
      <div data-nessie-private><FinanceDataTable model={refunds.table} expandable={false} /></div>
      {refunds.pagination.pageCount > 1 ? <PaginationFooter {...refunds.pagination} label=""
        showPageSize={false} onPageSizeChange={() => undefined} onPageChange={setRefundPage} /> : null}
    </Section>
  </>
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
