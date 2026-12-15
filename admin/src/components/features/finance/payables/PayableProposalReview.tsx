import { useTranslation } from 'react-i18next'
import { FinancePayableProposalSchema } from '@nessie/schemas/finance-payables'
import { useFinanceProposalReview } from '../../../../facades/finance-proposals'
import { payablePath } from '../../../../facades/finance-payables/model'
import { withQueryParams } from '../../../../lib/url'
import { useOpenRoute } from '../../../../navigation/useOpenRoute'
import { CashFacts } from '../cash/CashFacts'
import { FinanceProposalDecision } from '../FinanceProposalDecision'
import { FinanceProposalSection, formatFinanceMoney, formatFinanceUtcDate } from '../FinanceProposalSection'

export function PayableProposalReview({ supplierId, billId, proposalId, write, onCompleted }: {
  supplierId: string; billId?: string; proposalId?: string; write: boolean; onCompleted: () => void
}) {
  const { t, i18n } = useTranslation('finance')
  const open = useOpenRoute()
  const proposals = useFinanceProposalReview({
    key: ['payable-proposals', supplierId, billId],
    listPath: withQueryParams('/api/v1/finance/cash/payables/proposals', { supplierId, billId }),
    proposalId, schema: FinancePayableProposalSchema, onCompleted,
    matches: row => row.review.supplier.id === supplierId && row.review.bill?.id === billId,
  })
  const money = (value: { amount: string; currency: string }) => formatFinanceMoney(value, i18n.language)
  const day = (value: string) => formatFinanceUtcDate(value, i18n.language)
  const fact = (key: string, value: string) => ({ label: t(key), value })
  return <FinanceProposalSection title={t('payables.review.title')} proposals={proposals} showOnError hideRetry>
    {rows => rows.map(row => {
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
        {row.status === 'pending' ? <FinanceProposalDecision
          approveLabel={t('payables.review.approve')}
          declineLabel={t('payables.review.decline')}
          canApprove={write} hideApprove={!write} minHeight={false}
          saving={proposals.saving} canUse={() => true}
          decide={choice => { void proposals.decide(row, choice) }}
        /> : null}
        {output && !billId ? <button type="button" className="admin-button admin-button-secondary self-start"
          onClick={() => { if (proposals.canUse()) void open(payablePath(supplierId, output.billId)) }}>
          {t('payables.review.openBill')}
        </button> : null}
      </div>
    })}
  </FinanceProposalSection>
}
