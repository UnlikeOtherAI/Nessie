import { FinanceCashBankMatchProposalSchema } from '@nessie/schemas/finance-cash'
import { useTranslation } from 'react-i18next'
import { bankAmount, bankDate } from '../../../../facades/finance-cash/bank-model'
import { financeProposalStatusKey, useFinanceProposalReview } from '../../../../facades/finance-proposals'
import { Section } from '../../../shared/PageBody'
import { BankFeedback } from './BankFeedback'
import { BankMatchComparison } from './BankMatchHistory'

export function BankMatchProposals({
  lineId, accountId, proposalId, previousMatchKey, matchedIds, canDecide, onCompleted,
}: {
  lineId: string; accountId: string; proposalId?: string; previousMatchKey: string | null; matchedIds: string[]
  canDecide: () => boolean; onCompleted: () => void
}) {
  const { t, i18n: { language } } = useTranslation('finance')
  const { t: approval } = useTranslation('channels')
  const { t: permission } = useTranslation('emailTriggerReplies')
  const proposals = useFinanceProposalReview({
    key: ['bank-match-proposals', lineId, accountId],
    listPath: `/api/v1/finance/cash/bank-lines/${lineId}/proposals`,
    proposalId, schema: FinanceCashBankMatchProposalSchema,
    matches: row => row.review.lineId === lineId && row.review.accountId === accountId,
    onCompleted,
  })
  const { decide, failure, saving, target } = proposals
  if (!target && !proposals.data?.length) return null
  return <>
    {failure || proposals.isError
      ? <BankFeedback error={failure?.error ?? proposals.error} retry={proposals.refetch} />
      : target && proposals.isLoading ? <p role="status">{t('cash.loading')}</p> : null}
    {proposals.data?.map(row => {
      const { review } = row
      const pending = row.status === 'pending'
      const stale = pending && (review.previousMatchKey !== previousMatchKey
        || matchedIds.length !== review.previousEntries.length
        || review.previousEntries.some(entry => !matchedIds.includes(entry.id)))
      const action = !review.entries.length ? 'cash.action.unmatch'
        : review.entries.length === 1 ? 'cash.action.match' : 'bank.matchSelected'
      return <Section key={row.id} title={t(action)}>
        <p role="status">{approval(financeProposalStatusKey[row.status])}</p>
        <p className="break-words">
          {review.lineDescription} · {bankDate(review.lineDate, language)} ·{' '}
          <bdi className="whitespace-nowrap tabular-nums">{bankAmount(review.lineAmount, review.currency, language)}</bdi>
        </p>
        <BankMatchComparison previousEntries={review.previousEntries} entries={review.entries} />
        {pending ? <div className="flex flex-wrap gap-2">
          <button type="button" className="admin-button admin-button-primary"
            disabled={saving || stale || !canDecide() || !proposals.canUse()}
            onClick={() => { if (!stale && canDecide()) void decide(row, 'approved') }}>{t(action)}</button>
          <button type="button" className="admin-button admin-button-secondary"
            disabled={saving || !proposals.canUse()}
            onClick={() => { void decide(row, 'declined') }}>{permission('decline')}</button>
        </div> : null}
        {stale ? <p role="alert">{t('cash.conflict')}</p> : null}
      </Section>
    })}
  </>
}
