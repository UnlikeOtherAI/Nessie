import { useTranslation } from 'react-i18next'
import { FinanceCashReceiptProposalSchema } from '@nessie/schemas/finance-cash'

import { cashErrorKey } from '../../../../facades/finance-cash/api'
import { formatNativeSummaryAmount } from '../../../../facades/finance-native-summary/presentation'
import { useFinanceProposalReview } from '../../../../facades/finance-proposals'
import { Section } from '../../../shared/PageBody'

const statusKey = {
  pending: 'child.approvalGate.statusPending', completed: 'child.approvalGate.statusApproved',
  declined: 'child.approvalGate.statusRejected', cancelled: 'child.approvalGate.statusCancelled',
  expired: 'child.approvalGate.statusExpired',
} as const

export function CashReceiptProposals({ receiptId, proposalId, revision, canPost, onPosted }: {
  receiptId: string; proposalId?: string; revision: number; canPost: boolean; onPosted: () => void
}) {
  const { t, i18n } = useTranslation('finance')
  const { t: approval } = useTranslation('channels')
  const { t: permission } = useTranslation('emailTriggerReplies')
  const proposals = useFinanceProposalReview({ key: ['receipt-proposals', receiptId],
    listPath: `/api/finance/cash/receipts/${receiptId}/proposals`, proposalId, schema: FinanceCashReceiptProposalSchema,
    matches: row => row.review.receiptId === receiptId, onCompleted: onPosted })
  const { decide, failure, saving, target } = proposals
  const date = new Intl.DateTimeFormat(i18n.language, { dateStyle: 'medium', timeZone: 'UTC' })
  const dateTime = new Intl.DateTimeFormat(i18n.language, { dateStyle: 'medium', timeStyle: 'short' })

  if (!target && !proposals.data?.length) return null
  return <Section title={t('cash.action.postReceipt')}>
    {failure || proposals.isError ? <div className="grid justify-items-start gap-2">
      <p role="alert">{t('cash.' + cashErrorKey(failure?.error ?? proposals.error))}</p>
      <button type="button" className="admin-button admin-button-secondary" onClick={proposals.refetch}>{t('cash.retry')}</button>
    </div> : null}
    {target && proposals.isLoading ? <p role="status">{t('cash.loading')}</p> : null}
    {proposals.data?.map(row => <div key={row.id} className="grid gap-2">
      <p role="status">{approval(statusKey[row.status])}</p>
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
          disabled={saving || !canPost || row.review.revision !== revision || !proposals.canUse()}
          onClick={() => { void decide(row, 'approved') }}>{t('cash.action.postReceipt')}</button>
        <button type="button" className="admin-button admin-button-secondary" disabled={saving || !proposals.canUse()}
          onClick={() => { void decide(row, 'declined') }}>{permission('decline')}</button>
        {row.review.revision !== revision ? <p role="alert">{t('cash.conflict')}</p> : null}
      </div> : null}
    </div>)}
  </Section>
}
