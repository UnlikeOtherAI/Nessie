import { useTranslation } from 'react-i18next'
import type { FinanceClientRef } from '@nessie/schemas'
import { FinanceNativeSettlementProposalSchema } from '@nessie/schemas/finance-native-settlement'
import { useFinanceClientResolution } from '../../../../facades/finance-clients/hooks'
import { financeClientPath, sameFinanceReference } from '../../../../facades/finance-clients/model'
import type { SettlementFilter } from '../../../../facades/finance-native-settlements/contracts'
import { useFinanceProposalReview } from '../../../../facades/finance-proposals'
import { withQueryParams } from '../../../../lib/url'
import { useOpenRoute } from '../../../../navigation/useOpenRoute'
import { FinanceProposalDecision, FinanceProposalStatus } from '../FinanceProposalDecision'
import {
  FinanceKeyValueList, FinanceProposalSection, formatFinanceMoney, formatFinanceUtcDate,
} from '../FinanceProposalSection'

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

export function SettlementProposals({ ledgerId, proposalId, filter, canRecord, onRecorded }: {
  ledgerId: string; proposalId?: string; filter: SettlementFilter | null; canRecord: boolean; onRecorded: () => void
}) {
  const { t, i18n } = useTranslation('financeNativeSettlements')
  const { t: common } = useTranslation('common')
  const review = useFinanceProposalReview({
    key: ['settlement-proposals', ledgerId, filter], proposalId,
    listPath: withQueryParams('/api/v1/finance/native/settlements/proposals', { ledgerId }),
    schema: FinanceNativeSettlementProposalSchema,
    matches: row => row.review.ledgerId === ledgerId
      && (!filter || sameFinanceReference(filter.client, row.review.debtor)),
    onCompleted: onRecorded,
  })
  return <FinanceProposalSection
    title={t('actions.settlement.record')}
    proposals={review}
    errorMessage={() => t('states.unavailable')}
    loadingMessage={t('states.pending')}
    retryLabel={common('retry')}
  >
    {rows => rows.map(row => <section key={row.id} className="grid gap-3" data-nessie-private>
      <FinanceProposalStatus status={row.status} expiresAt={row.expiresAt} />
      <FinanceKeyValueList items={[
        { label: t('fields.amount'), value: formatFinanceMoney(row.review.money, i18n.language), bdi: true },
        { label: t('fields.date'), value: formatFinanceUtcDate(row.review.receivedDate, i18n.language) },
        {
          label: t('fields.debtor'),
          value: <ReviewedDebtor debtor={row.review.debtor} expectedVersion={row.review.reviewed.debtor.recordVersion}
            canUse={review.canUse} />,
        },
        { label: t('fields.payerDescription'), value: row.review.payer.description, bdi: true },
        { label: t('statementReference'), value: row.review.evidence.reference, bdi: true },
      ]} />
      {row.status === 'pending' ? <FinanceProposalDecision approveLabel={t('actions.settlement.record')}
        canApprove={canRecord} saving={review.saving} canUse={review.canUse}
        decide={choice => { void review.decide(row, choice) }} /> : null}
    </section>)}
  </FinanceProposalSection>
}
