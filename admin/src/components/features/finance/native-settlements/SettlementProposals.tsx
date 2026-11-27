import { useTranslation } from 'react-i18next'
import type { FinanceClientRef } from '@nessie/schemas'
import { FinanceNativeSettlementProposalSchema, type FinanceNativeSettlementProposal } from '@nessie/schemas/finance-native-settlement'
import { useFinanceClientResolution } from '../../../../facades/finance-clients/hooks'
import { financeClientPath, sameFinanceReference } from '../../../../facades/finance-clients/model'
import type { SettlementFilter } from '../../../../facades/finance-native-settlements/contracts'
import { formatNativeSummaryAmount } from '../../../../facades/finance-native-summary/presentation'
import { useFinanceProposalReview } from '../../../../facades/finance-proposals'
import { useOpenRoute } from '../../../../navigation/useOpenRoute'
import { Section } from '../../../shared/PageBody'

const statusKey = {
  pending: 'child.approvalGate.statusPending', completed: 'child.approvalGate.statusApproved',
  declined: 'child.approvalGate.statusRejected', cancelled: 'child.approvalGate.statusCancelled',
  expired: 'child.approvalGate.statusExpired',
} as const

export function ReviewedDebtor({ debtor, expectedVersion, canUse }: {
  debtor: FinanceClientRef; expectedVersion?: string | null; canUse: () => boolean
}) {
  const { t } = useTranslation('financeNativeSettlements')
  const open = useOpenRoute()
  const current = useFinanceClientResolution(debtor, expectedVersion ?? '').data?.client
  const matches = current && (expectedVersion === undefined || current.recordVersion === expectedVersion)
  const label = (matches && current.displayName) || debtor.nativeRecordId
  return <div className="grid justify-items-start gap-1">
    <bdi>{label}</bdi>
    <button type="button" className="admin-button admin-button-secondary min-h-11" disabled={!canUse()}
      onClick={() => { if (canUse()) void open(financeClientPath(debtor)) }}>{t('openDebtor')}</button>
  </div>
}

export function SettlementProposalStatus({ status, expiresAt }: {
  status: FinanceNativeSettlementProposal['status']; expiresAt: string
}) {
  const { t: decision, i18n } = useTranslation('emailTriggerReplies')
  const { t: approval } = useTranslation('channels')
  return <>
    <p role="status">{approval(statusKey[status])}</p>
    <p>{decision('expires')} <time dateTime={expiresAt}>{new Intl.DateTimeFormat(i18n.language, {
      dateStyle: 'medium', timeStyle: 'short',
    }).format(new Date(expiresAt))}</time></p>
  </>
}

export function SettlementProposalDecision({ approveLabel, canApprove, saving, canUse, decide }: {
  approveLabel: string; canApprove: boolean; saving: boolean; canUse: () => boolean;
  decide: (value: 'approved' | 'declined') => void
}) {
  const { t: decision } = useTranslation('emailTriggerReplies')
  return <div className="flex flex-wrap gap-2">
    <button type="button" className="admin-button admin-button-primary min-h-11"
      disabled={saving || !canApprove || !canUse()} onClick={() => decide('approved')}>{approveLabel}</button>
    <button type="button" className="admin-button admin-button-secondary min-h-11"
      disabled={saving || !canUse()} onClick={() => decide('declined')}>{decision('decline')}</button>
  </div>
}

export function SettlementProposals({ ledgerId, proposalId, filter, canRecord, onRecorded }: {
  ledgerId: string; proposalId?: string; filter: SettlementFilter | null; canRecord: boolean; onRecorded: () => void
}) {
  const { t, i18n } = useTranslation('financeNativeSettlements')
  const { t: common } = useTranslation('common')
  const review = useFinanceProposalReview({ key: ['settlement-proposals', ledgerId, filter], proposalId,
    listPath: `/api/finance/native/settlements/proposals?ledgerId=${encodeURIComponent(ledgerId)}`,
    schema: FinanceNativeSettlementProposalSchema,
    matches: row => row.review.ledgerId === ledgerId
      && (!filter || sameFinanceReference(filter.client, row.review.debtor)),
    onCompleted: onRecorded,
  })
  if (!review.target && !review.data?.length) return null
  const dates = new Intl.DateTimeFormat(i18n.language, { dateStyle: 'medium', timeZone: 'UTC' })
  return <Section title={t('actions.settlement.record')}>
    {review.failure || review.isError ? <div className="grid justify-items-start gap-2">
      <p role="alert">{t('states.unavailable')}</p>
      <button type="button" className="admin-button admin-button-secondary" onClick={review.refetch}>
        {common('retry')}</button>
    </div> : null}
    {review.target && review.isLoading ? <p role="status">{t('states.pending')}</p> : null}
    {review.data?.map(row => <section key={row.id} className="grid gap-3" data-nessie-private>
      <SettlementProposalStatus status={row.status} expiresAt={row.expiresAt} />
      <dl className="grid grid-cols-[auto_1fr] gap-x-3 gap-y-1">
        <dt>{t('fields.amount')}</dt>
        <dd><bdi>{formatNativeSummaryAmount(row.review.money.amount, i18n.language)} {row.review.money.currency}</bdi>
        </dd>
        <dt>{t('fields.date')}</dt><dd>{dates.format(new Date(row.review.receivedDate + 'T00:00:00Z'))}</dd>
        <dt>{t('fields.debtor')}</dt>
        <dd><ReviewedDebtor debtor={row.review.debtor} expectedVersion={row.review.reviewed.debtor.recordVersion}
          canUse={review.canUse} /></dd>
        <dt>{t('fields.payerDescription')}</dt><dd><bdi>{row.review.payer.description}</bdi></dd>
        <dt>{t('statementReference')}</dt><dd><bdi>{row.review.evidence.reference}</bdi></dd>
      </dl>
      {row.status === 'pending' ? <SettlementProposalDecision approveLabel={t('actions.settlement.record')}
        canApprove={canRecord} saving={review.saving} canUse={review.canUse}
        decide={choice => { void review.decide(row, choice) }} /> : null}
    </section>)}
  </Section>
}
