import { useTranslation } from 'react-i18next'
import { z } from 'zod'
import { FinanceCashEffectProposalSchema, FinanceCashReceiptProposalSchema } from '@nessie/schemas/finance-cash'

import { cashErrorKey } from '../../../../facades/finance-cash/api'
import { formatNativeSummaryAmount } from '../../../../facades/finance-native-summary/presentation'
import { useFinanceProposalReview } from '../../../../facades/finance-proposals'
import { Section } from '../../../shared/PageBody'
import { CashEffectReview, cashProposalStatuses } from './CashEffectProposals'

const receiptProposal = z.union([FinanceCashReceiptProposalSchema, FinanceCashEffectProposalSchema])
const posting = FinanceCashReceiptProposalSchema.shape.operation.value

export function CashReceiptProposals({ receiptId, proposalId, revision, canPost, canVoid, canUse, onPosted }: {
  receiptId: string; proposalId?: string; revision: number; canPost: boolean; canVoid: boolean;
  canUse: () => boolean; onPosted: () => void
}) {
  const { t, i18n } = useTranslation('finance')
  const { t: approval } = useTranslation('channels')
  const { t: permission } = useTranslation('emailTriggerReplies')
  const proposals = useFinanceProposalReview({ key: ['receipt-proposals', receiptId],
    listPath: `/api/finance/cash/receipts/${receiptId}/proposals?include=voiding`, proposalId, schema: receiptProposal,
    matches: row => row.operation === posting ? row.review.receiptId === receiptId
      : row.review.command.action === 'voidReceipt' && row.review.command.receiptId === receiptId, onCompleted: onPosted })
  const { decide, failure, saving, target } = proposals
  const mayReview = () => canUse() && proposals.canUse()
  const date = new Intl.DateTimeFormat(i18n.language, { dateStyle: 'medium', timeZone: 'UTC' })
  const dateTime = new Intl.DateTimeFormat(i18n.language, { dateStyle: 'medium', timeStyle: 'short' })

  if (!target && !proposals.data?.length) return null
  return <Section title={t('cashEffects.approvals')}>
    {failure || proposals.isError ? <div className="grid justify-items-start gap-2">
      <p role="alert">{t('cash.' + cashErrorKey(failure?.error ?? proposals.error))}</p>
      <button type="button" className="admin-button admin-button-secondary" onClick={proposals.refetch}>{t('cash.retry')}</button>
    </div> : null}
    {target && proposals.isLoading ? <p role="status">{t('cash.loading')}</p> : null}
    {proposals.data?.map(row => row.operation !== posting ? <CashEffectReview key={row.id} proposal={row}
      saving={saving} canUse={mayReview} canApprove={canVoid && row.review.command.action === 'voidReceipt'
        && row.review.command.expectedRevision === revision} decide={decision => { void decide(row, decision) }} />
      : <div key={row.id} className="grid gap-2">
      <h3>{t('cash.action.postReceipt')}</h3>
      <p role="status">{approval('child.approvalGate.' + cashProposalStatuses[row.status])}</p>
      <p>{t('cash.postReceiptHelp', { amount: `${formatNativeSummaryAmount(row.review.money.amount, i18n.language)} ${row.review.money.currency}` })}</p>
      <dl className="grid grid-cols-[auto_1fr] gap-x-3 gap-y-1">
        <dt>{t('cash.account')}</dt><dd><bdi>{row.review.accountName}</bdi></dd>
        <dt>{t('cash.paidDate')}</dt><dd>{date.format(new Date(row.review.date + 'T00:00:00Z'))}</dd>
        {row.status === 'pending' ? <>
          <dt>{permission('expires')}</dt><dd>{dateTime.format(new Date(row.expiresAt))}</dd>
        </> : null}
      </dl>
      {row.status === 'pending' ? <div className="flex flex-wrap gap-2">
        <button type="button" className="admin-button admin-button-primary"
          disabled={saving || !canPost || row.review.revision !== revision || !mayReview()}
          onClick={() => { void decide(row, 'approved') }}>{t('cash.action.postReceipt')}</button>
        <button type="button" className="admin-button admin-button-secondary" disabled={saving || !mayReview()}
          onClick={() => { void decide(row, 'declined') }}>{permission('decline')}</button>
        {row.review.revision !== revision ? <p role="alert">{t('cash.conflict')}</p> : null}
      </div> : null}
    </div>)}
  </Section>
}
