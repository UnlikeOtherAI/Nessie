import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import type { FinanceNativeAllocationSource } from '@nessie/schemas'
import { useFinancePageRead } from '../../../../facades/finance-page-read'
import { useSettlementBinding } from '../../../../facades/finance-native-settlements/provider'
import { readSettlementDocuments, readSettlementInvoice, snapshotOfPoint } from '../../../../facades/finance-native-settlements/boundary'
import type { SettlementContext, SettlementSourceRead } from '../../../../facades/finance-native-settlements/contracts'
import type { useSettlementJournal } from '../../../../facades/finance-native-settlements/useSettlementJournal'
import { Section } from '../../../shared/PageBody'
import { FinanceFieldControl } from '../FinanceFieldControl'
import { settlementInvoiceChoicePresentation } from '../../../../facades/finance-native-settlements/presentation'
import { PaginationFooter } from '../../../shared/PaginationFooter'
import { SettlementActionForm } from './SettlementActionForm'
import { SettlementState } from './SettlementSections'

export const SettlementAllocationChoice = ({ context, source, current, journal, canUse }: {
  context: SettlementContext; source: FinanceNativeAllocationSource; current: SettlementSourceRead;
  journal: ReturnType<typeof useSettlementJournal>; canUse: () => boolean
}) => {
  const { t, i18n } = useTranslation('financeNativeSettlements'); const binding = useSettlementBinding()!
  const [trail, setTrail] = useState<string[]>([])
  const [invoiceId, setInvoiceId] = useState('')
  const snapshot = snapshotOfPoint(current.coverage.point)
  const page = useFinancePageRead(['native-allocation-invoices', snapshot, trail], async () =>
    readSettlementDocuments(await binding.adapter.listDocuments({ snapshot, kind: 'invoice',
      filter: { basis: 'economic_debtor', client: current.compatibility.economicDebtor },
      cursor: trail.at(-1), limit: 25 }), context, current, 'invoice'), canUse())
  const invoice = useFinancePageRead(['native-allocation-invoice', snapshot, invoiceId], async () =>
    readSettlementInvoice(await binding.adapter.getInvoiceBalance({ snapshot, invoiceId }),
      context, invoiceId, current), Boolean(invoiceId) && page.canUse() && canUse())
  const model = settlementInvoiceChoicePresentation(page.data?.documents ?? [], current, invoiceId, i18n.language, t)
  return <Section title={model.title}>
    <p>{model.description}</p>
    {page.isError ? <SettlementState state="unavailable" retry={page.refetch} /> : !page.data
      ? <SettlementState state="pending" /> : <>
        <FinanceFieldControl field={model.field} change={(_, id) => setInvoiceId(id)} />
        {model.empty ? <p>{model.empty}</p> : null}
        <PaginationFooter canNext={Boolean(page.data.nextCursor)} canPrevious={trail.length > 0}
          label="" page={trail.length} pageCount={trail.length + (page.data.nextCursor ? 2 : 1)}
          pageSize={25} showPageSize={false} onPageSizeChange={() => undefined} onPageChange={next => {
            if (!page.canUse()) return
            setInvoiceId('')
            if (next < trail.length) setTrail(value => value.slice(0, -1))
            else if (page.data!.nextCursor) setTrail(value => [...value, page.data!.nextCursor!])
          }} />
      </>}
    {invoiceId && invoice.isError ? <SettlementState state="source" retry={invoice.refetch} /> : null}
    {invoice.data ? <>
      <p data-nessie-private>{t('due')}: {invoice.data.balance.outstanding.amount} {invoice.data.balance.outstanding.currency}</p>
      <SettlementActionForm mode="allocation.create" context={context} current={current} source={source}
        invoiceId={invoiceId} destinationLabel={invoice.data.document.value.number} journal={journal}
        canUse={() => canUse() && page.canUse() && invoice.canUse()} />
    </> : null}
  </Section>
}
