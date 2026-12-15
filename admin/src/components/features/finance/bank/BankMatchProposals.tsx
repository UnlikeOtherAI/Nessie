import { FinanceCashBankMatchProposalSchema } from '@nessie/schemas/finance-cash'
import { useTranslation } from 'react-i18next'
import { bankAmount, bankDate } from '../../../../facades/finance-cash/bank-model'
import { useFinanceProposalReview } from '../../../../facades/finance-proposals'
import { Section } from '../../../shared/PageBody'
import { FinanceProposalDecision, FinanceProposalStatus } from '../FinanceProposalDecision'
import { FinanceProposalSection } from '../FinanceProposalSection'
import { BankMatchComparison } from './BankMatchHistory'

export function BankMatchProposals({
  lineId, accountId, proposalId, previousMatchKey, matchedIds, canDecide, onCompleted,
}: {
  lineId: string; accountId: string; proposalId?: string; previousMatchKey: string | null; matchedIds: string[]
  canDecide: () => boolean; onCompleted: () => void
}) {
  const { t, i18n: { language } } = useTranslation('finance')
  const proposals = useFinanceProposalReview({
    key: ['bank-match-proposals', lineId, accountId],
    listPath: `/api/v1/finance/cash/bank-lines/${lineId}/proposals`,
    proposalId, schema: FinanceCashBankMatchProposalSchema,
    matches: row => row.review.lineId === lineId && row.review.accountId === accountId,
    onCompleted,
  })
  return <FinanceProposalSection proposals={proposals} tone="notice">
    {rows => rows.map(row => {
      const { review } = row
      const pending = row.status === 'pending'
      const stale = pending && (review.previousMatchKey !== previousMatchKey
        || matchedIds.length !== review.previousEntries.length
        || review.previousEntries.some(entry => !matchedIds.includes(entry.id)))
      const action = !review.entries.length ? 'cash.action.unmatch'
        : review.entries.length === 1 ? 'cash.action.match' : 'bank.matchSelected'
      return <Section key={row.id} title={t(action)}>
        <FinanceProposalStatus status={row.status} showExpiry={false} />
        <p className="break-words">
          {review.lineDescription} · {bankDate(review.lineDate, language)} ·{' '}
          <bdi className="whitespace-nowrap tabular-nums">{bankAmount(review.lineAmount, review.currency, language)}</bdi>
        </p>
        <BankMatchComparison previousEntries={review.previousEntries} entries={review.entries} />
        {pending ? <FinanceProposalDecision
          approveLabel={t(action)} canApprove={!stale && canDecide()} minHeight={false}
          saving={proposals.saving} canUse={proposals.canUse}
          decide={choice => { if (choice === 'declined' || (!stale && canDecide())) void proposals.decide(row, choice) }}
        /> : null}
        {stale ? <p role="alert">{t('cash.conflict')}</p> : null}
      </Section>
    })}
  </FinanceProposalSection>
}
