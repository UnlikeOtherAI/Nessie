import { useTranslation } from 'react-i18next'
import { ApiClientError } from '@nessie/client-core'
import { financePagePath } from '@nessie/schemas/finance-intents'
import { FinanceNativeApplicationProposalSchema, type FinanceNativeApplicationProposal }
  from '@nessie/schemas/finance-native-settlement'
import { sameFinanceReference } from '../../../../facades/finance-clients/model'
import type { SettlementContext, SettlementFilter } from '../../../../facades/finance-native-settlements/contracts'
import { useFinanceProposalReview } from '../../../../facades/finance-proposals'
import { withQueryParams } from '../../../../lib/url'
import { useOpenRoute } from '../../../../navigation/useOpenRoute'
import { FinanceProposalDecision, FinanceProposalStatus } from '../FinanceProposalDecision'
import {
  FinanceKeyValueList, FinanceProposalSection, formatFinanceMoney, formatFinanceUtcDate,
} from '../FinanceProposalSection'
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
  const format = (money: { amount: string; currency: string }) => formatFinanceMoney(money, i18n.language)
  const source = review.capacity.source
  const sourcePage = source.kind === 'settlement' ? financePagePath('settlement', source.settlementId)
    : financePagePath('credit', source.creditId)
  return <>
    <h3 className="font-medium">{t(actionLabel[review.action])}</h3>
    <p>{t(meaning[review.action])}</p>
    <FinanceKeyValueList items={[
      { label: t('fields.amount'), value: format(review.money), bdi: true },
      { label: t('fields.date'), value: formatFinanceUtcDate(review.date, i18n.language) },
      { label: t('fields.debtor'), value: <ReviewedDebtor debtor={review.debtor} canUse={canUse} /> },
      {
        label: t(source.kind === 'credit' ? 'creditSource' : 'receiptTitle'),
        value: <button type="button" className="admin-button admin-button-secondary admin-button-wrap min-h-11"
          disabled={!canUse()} onClick={() => { if (canUse()) void open(sourcePage) }}>
          <bdi>{review.sourceLabel}</bdi>
        </button>,
      },
      { label: t('capacity.available'), value: format(review.capacity.available), bdi: true },
      ...('invoice' in review ? [
        {
          label: t('destination'),
          value: <button type="button" className="admin-button admin-button-secondary admin-button-wrap min-h-11"
            disabled={!canUse()} onClick={() => {
              if (canUse()) void open(financePagePath('invoice', review.invoice.balance.invoiceId))
            }}><bdi>{review.invoice.number}</bdi></button>,
        },
        { label: t('due'), value: format(review.invoice.balance.outstanding), bdi: true },
      ] : []),
      review.action === 'allocation.create' && {
        label: t('fields.disputedAmount'),
        value: review.disputedAmount ? format(review.disputedAmount) : t('notKnown'),
        bdi: Boolean(review.disputedAmount),
      },
      review.action === 'allocation.reverse' && { label: t('fields.reason'), value: review.reason, bdi: true },
      review.action === 'refund.record' && { label: t('statementReference'), value: review.evidence.reference, bdi: true },
    ]} />
  </>
}

export function ApplicationProposals({ context, proposalId, filter, canUse, onCompleted }: {
  context: SettlementContext; proposalId?: string; filter: SettlementFilter | null; canUse: () => boolean;
  onCompleted: () => void
}) {
  const { t } = useTranslation('financeNativeSettlements')
  const { t: common } = useTranslation('common')
  const { ledgerId } = context
  const review = useFinanceProposalReview({
    key: ['application-proposals', ledgerId, filter], proposalId,
    listPath: withQueryParams('/api/v1/finance/native/allocations/proposals', { ledgerId }),
    schema: FinanceNativeApplicationProposalSchema,
    matches: row => row.review.ledgerId === ledgerId
      && (!filter || sameFinanceReference(filter.client, row.review.debtor)),
    onCompleted,
  })
  const active = () => canUse() && review.canUse()
  return <FinanceProposalSection
    title={t('reviewTitle')}
    proposals={review}
    errorMessage={err => t(err instanceof ApiClientError && err.status === 409 ? 'states.conflict' : 'states.unavailable')}
    loadingMessage={t('states.pending')}
    retryLabel={common('retry')}
  >
    {rows => rows.map(row => <section key={row.id} className="grid gap-3" data-nessie-private>
      <FinanceProposalStatus status={row.status} expiresAt={row.expiresAt} />
      <ApplicationFacts review={row.review} canUse={active} />
      {row.status === 'pending' ? <FinanceProposalDecision approveLabel={t(actionLabel[row.review.action])}
        canApprove={context.effects === 'admitted' && context.actions.includes(row.review.action)}
        saving={review.saving} canUse={active} decide={decision => { void review.decide(row, decision) }} /> : null}
    </section>)}
  </FinanceProposalSection>
}
