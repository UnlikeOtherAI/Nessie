import { useTranslation } from 'react-i18next'
import { z } from 'zod'
import { FinanceCashEffectProposalSchema, FinanceCashReceiptProposalSchema } from '@nessie/schemas/finance-cash'
import { useFinanceProposalReview } from '../../../../facades/finance-proposals'
import { FinanceProposalDecision, FinanceProposalStatus } from '../FinanceProposalDecision'
import {
  FinanceKeyValueList, FinanceProposalSection, formatFinanceDateTime, formatFinanceMoney, formatFinanceUtcDate,
} from '../FinanceProposalSection'
import { CashEffectReview } from './CashEffectProposals'

const receiptProposal = z.union([FinanceCashReceiptProposalSchema, FinanceCashEffectProposalSchema])
const posting = FinanceCashReceiptProposalSchema.shape.operation.value

export function CashReceiptProposals({ receiptId, proposalId, revision, canPost, canVoid, canUse, onPosted }: {
  receiptId: string; proposalId?: string; revision: number; canPost: boolean; canVoid: boolean;
  canUse: () => boolean; onPosted: () => void
}) {
  const { t, i18n } = useTranslation('finance')
  const { t: permission } = useTranslation('emailTriggerReplies')
  const proposals = useFinanceProposalReview({
    key: ['receipt-proposals', receiptId],
    listPath: `/api/v1/finance/cash/receipts/${receiptId}/proposals?include=voiding`,
    proposalId, schema: receiptProposal,
    matches: row => row.operation === posting ? row.review.receiptId === receiptId
      : row.review.command.action === 'voidReceipt' && row.review.command.receiptId === receiptId,
    onCompleted: onPosted,
  })
  const mayReview = () => canUse() && proposals.canUse()
  return <FinanceProposalSection title={t('cashEffects.approvals')} proposals={proposals}>
    {rows => rows.map(row => row.operation !== posting ? <CashEffectReview key={row.id} proposal={row}
      saving={proposals.saving} canUse={mayReview} canApprove={canVoid && row.review.command.action === 'voidReceipt'
        && row.review.command.expectedRevision === revision}
          decide={decision => { void proposals.decide(row, decision) }} />
      : <div key={row.id} className="grid gap-2">
        <h3>{t('cash.action.postReceipt')}</h3>
        <FinanceProposalStatus status={row.status} showExpiry={false} />
        <p>{t('cash.postReceiptHelp', { amount: formatFinanceMoney(row.review.money, i18n.language) })}</p>
        <FinanceKeyValueList items={[
          { label: t('cash.account'), value: row.review.accountName, bdi: true },
          { label: t('cash.paidDate'), value: formatFinanceUtcDate(row.review.date, i18n.language) },
          row.status === 'pending' && { label: permission('expires'), value: formatFinanceDateTime(row.expiresAt, i18n.language) },
        ]} />
        {row.status === 'pending' ? <>
          <FinanceProposalDecision
            approveLabel={t('cash.action.postReceipt')}
            canApprove={canPost && row.review.revision === revision}
            minHeight={false} saving={proposals.saving} canUse={mayReview}
            decide={decision => { void proposals.decide(row, decision) }}
          />
          {row.review.revision !== revision ? <p role="alert">{t('cash.conflict')}</p> : null}
        </> : null}
      </div>)}
  </FinanceProposalSection>
}
