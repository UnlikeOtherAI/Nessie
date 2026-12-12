import { useTranslation } from 'react-i18next'
import { FinancePayableProposalSchema } from '@nessie/schemas/finance-payables'
import type { FinanceMoney } from '@nessie/schemas/finance-money'
import { cashErrorKey } from '../../../../facades/finance-cash/api'
import { formatNativeSummaryAmount } from '../../../../facades/finance-native-summary/presentation'
import { useFinanceProposalReview } from '../../../../facades/finance-proposals'
import { payablePath } from '../../../../facades/finance-payables/model'
import { useOpenRoute } from '../../../../navigation/useOpenRoute'
import { Section } from '../../../shared/PageBody'
import { CashFacts } from '../cash/CashFacts'

export function PayableProposalReview({ supplierId, billId, proposalId, write, onCompleted }: {
  supplierId: string; billId?: string; proposalId?: string; write: boolean; onCompleted: () => void
}) {
  const { t, i18n } = useTranslation('finance')
  const open = useOpenRoute()
  const query = new URLSearchParams({ supplierId, ...(billId && { billId }) })
  const proposals = useFinanceProposalReview({
    key: ['payable-proposals', supplierId, billId],
    listPath: '/api/v1/finance/cash/payables/proposals?' + query.toString(), proposalId,
    schema: FinancePayableProposalSchema, onCompleted,
    matches: row => row.review.supplier.id === supplierId && row.review.bill?.id === billId,
  })
  if (!proposals.data?.length && !proposals.target && !proposals.isError) return null

  const money = (value: FinanceMoney) => formatNativeSummaryAmount(value.amount, i18n.language) + ' ' + value.currency
  const dates = new Intl.DateTimeFormat(i18n.language, { dateStyle: 'medium', timeZone: 'UTC' })
  const day = (value: string) => dates.format(new Date(value + 'T00:00:00Z'))
  const fact = (key: string, value: string) => ({ label: t(key), value })
  return <Section title={t('payables.review.title')}>
    {proposals.isError || proposals.failure ? <p role="alert">
      {t('cash.' + cashErrorKey(proposals.failure?.error ?? proposals.error))}
    </p> : null}
    {!proposals.data && !proposals.isError ? <p role="status">{t('cash.loading')}</p> : null}
    {proposals.data?.map(row => {
      const review = row.review
      const output = row.receipt
      const facts = [
        fact('cash.status', t('payables.review.' + row.status)),
        fact('cash.supplier', review.supplier.name),
        ...(review.bill ? [fact('payables.billDetails', review.bill.reference)] : []),
        fact('cash.reference', review.reference),
        fact('cash.date', day(review.date)),
        fact('payables.dueOn', day(review.dueOn)),
        fact('cash.amount', money(review.amount)),
        fact('payables.outstanding', money(review.currentOutstanding)),
        fact('payables.review.resultingOutstanding', money(review.resultingOutstanding)),
        ...(review.originalAdjustment ? [fact('payables.review.originalAdjustment', review.originalAdjustment.reference)] : []),
        ...(review.sourceReceipt ? [fact('payables.source', review.sourceReceipt.label)] : []),
        ...(review.account ? [fact('cash.account', review.account.name)] : []),
        ...(review.existingDebit ? [
          fact('payables.recordedDebit',
            [review.existingDebit.description, day(review.existingDebit.bookedOn)].filter(Boolean).join(' · ')),
          fact('payables.review.cashEffect', t('payables.noCashChange')),
        ] : []),
        ...(review.cashEffect ? [fact('payables.review.cashEffect', money(review.cashEffect))] : []),
      ]
      return <div key={row.id} className="flex flex-col gap-2">
        <CashFacts model={{ id: row.id, title: t(review.existingDebit
          ? review.action === 'reversal' ? 'payables.detachDebit' : 'payables.linkDebit'
          : 'payables.' + review.action), facts }} />
        {row.status === 'pending' ? <div className="flex flex-wrap gap-2">
          {write ? <button type="button" className="admin-button admin-button-primary" disabled={proposals.saving}
            onClick={() => void proposals.decide(row, 'approved')}>{t('payables.review.approve')}</button> : null}
          <button type="button" className="admin-button admin-button-secondary" disabled={proposals.saving}
            onClick={() => void proposals.decide(row, 'declined')}>{t('payables.review.decline')}</button>
        </div> : null}
        {output && !billId ? <button type="button" className="admin-button admin-button-secondary self-start"
          onClick={() => {
            if (proposals.canUse()) void open(payablePath(supplierId, output.billId))
          }}>{t('payables.review.openBill')}</button> : null}
      </div>
    })}
  </Section>
}
