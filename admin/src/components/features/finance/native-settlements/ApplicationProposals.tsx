import { useTranslation } from 'react-i18next'
import { ApiClientError } from '@nessie/client-core'
import { financePagePath } from '@nessie/schemas/finance-intents'
import { FinanceNativeApplicationProposalSchema, type FinanceNativeApplicationProposal }
  from '@nessie/schemas/finance-native-settlement'
import { sameFinanceReference } from '../../../../facades/finance-clients/model'
import type { SettlementContext, SettlementFilter } from '../../../../facades/finance-native-settlements/contracts'
import { formatNativeSummaryAmount } from '../../../../facades/finance-native-summary/presentation'
import { useFinanceProposalReview } from '../../../../facades/finance-proposals'
import { useOpenRoute } from '../../../../navigation/useOpenRoute'
import { Section } from '../../../shared/PageBody'
import { FinanceProposalDecision, FinanceProposalStatus } from '../FinanceProposalDecision'
import { ReviewedDebtor } from './SettlementProposals'

const actionLabel = {
  'allocation.create': 'actions.allocation.create', 'allocation.reverse': 'actions.allocation.reverse',
  'refund.record': 'actions.refund.record',
} as const
const meaning = {
  'allocation.create': 'allocationMeaning', 'allocation.reverse': 'reversalMeaning', 'refund.record': 'refundMeaning',
} as const

function ApplicationFacts({ review, canUse }: {
  review: FinanceNativeApplicationProposal['review']; canUse: () => boolean
}) {
  const { t, i18n } = useTranslation('financeNativeSettlements')
  const open = useOpenRoute()
  const format = ({ amount, currency }: { amount: string; currency: string }) =>
    `${formatNativeSummaryAmount(amount, i18n.language)} ${currency}`
  const source = review.capacity.source
  const sourcePage = source.kind === 'settlement' ? financePagePath('settlement', source.settlementId)
    : financePagePath('credit', source.creditId)
  return <>
    <h3 className="font-medium">{t(actionLabel[review.action])}</h3>
    <p>{t(meaning[review.action])}</p>
    <dl className="grid grid-cols-[auto_1fr] gap-x-3 gap-y-1">
      <dt>{t('fields.amount')}</dt><dd><bdi>{format(review.money)}</bdi></dd>
      <dt>{t('fields.date')}</dt><dd>{new Intl.DateTimeFormat(i18n.language, {
        dateStyle: 'medium', timeZone: 'UTC',
      }).format(new Date(review.date + 'T00:00:00Z'))}</dd>
      <dt>{t('fields.debtor')}</dt><dd><ReviewedDebtor debtor={review.debtor} canUse={canUse} /></dd>
      <dt>{t(source.kind === 'credit' ? 'creditSource' : 'receiptTitle')}</dt>
      <dd><button type="button" className="admin-button admin-button-secondary admin-button-wrap min-h-11"
        disabled={!canUse()} onClick={() => { if (canUse()) void open(sourcePage) }}>
        <bdi>{review.sourceLabel}</bdi>
      </button></dd>
      <dt>{t('capacity.available')}</dt><dd><bdi>{format(review.capacity.available)}</bdi></dd>
      {'invoice' in review ? <>
        <dt>{t('destination')}</dt>
        <dd><button type="button" className="admin-button admin-button-secondary admin-button-wrap min-h-11"
          disabled={!canUse()} onClick={() => {
            if (canUse()) void open(financePagePath('invoice', review.invoice.balance.invoiceId))
          }}><bdi>{review.invoice.number}</bdi></button></dd>
        <dt>{t('due')}</dt><dd><bdi>{format(review.invoice.balance.outstanding)}</bdi></dd>
      </> : null}
      {review.action === 'allocation.create' ? <>
        <dt>{t('fields.disputedAmount')}</dt>
        <dd>{review.disputedAmount ? <bdi>{format(review.disputedAmount)}</bdi> : t('notKnown')}</dd>
      </> : null}
      {review.action === 'allocation.reverse' ? <>
        <dt>{t('fields.reason')}</dt><dd><bdi>{review.reason}</bdi></dd>
      </> : null}
      {review.action === 'refund.record' ? <>
        <dt>{t('statementReference')}</dt><dd><bdi>{review.evidence.reference}</bdi></dd>
      </> : null}
    </dl>
  </>
}

export function ApplicationProposals({ context, proposalId, filter, canUse, onCompleted }: {
  context: SettlementContext; proposalId?: string; filter: SettlementFilter | null; canUse: () => boolean;
  onCompleted: () => void
}) {
  const { t } = useTranslation('financeNativeSettlements')
  const { t: common } = useTranslation('common')
  const { ledgerId } = context
  const review = useFinanceProposalReview({ key: ['application-proposals', ledgerId, filter], proposalId,
    listPath: `/api/v1/finance/native/allocations/proposals?ledgerId=${encodeURIComponent(ledgerId)}`,
    schema: FinanceNativeApplicationProposalSchema,
    matches: row => row.review.ledgerId === ledgerId
      && (!filter || sameFinanceReference(filter.client, row.review.debtor)),
    onCompleted,
  })
  if (!review.target && !review.data?.length) return null
  const active = () => canUse() && review.canUse()
  const failure = review.failure?.error
  return <Section title={t('reviewTitle')}>
    {review.failure || review.isError ? <div className="grid justify-items-start gap-2">
      <p role="alert">{t(failure instanceof ApiClientError && failure.status === 409
        ? 'states.conflict' : 'states.unavailable')}</p>
      <button type="button" className="admin-button admin-button-secondary" onClick={review.refetch}>
        {common('retry')}</button>
    </div> : null}
    {review.target && review.isLoading ? <p role="status">{t('states.pending')}</p> : null}
    {review.data?.map(row => <section key={row.id} className="grid gap-3" data-nessie-private>
      <FinanceProposalStatus status={row.status} expiresAt={row.expiresAt} />
      <ApplicationFacts review={row.review} canUse={active} />
      {row.status === 'pending' ? <FinanceProposalDecision approveLabel={t(actionLabel[row.review.action])}
        canApprove={context.effects === 'admitted' && context.actions.includes(row.review.action)}
        saving={review.saving} canUse={active} decide={decision => { void review.decide(row, decision) }} /> : null}
    </section>)}
  </Section>
}
