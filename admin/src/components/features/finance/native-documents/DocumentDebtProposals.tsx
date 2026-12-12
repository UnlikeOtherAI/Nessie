import { ApiClientError } from '@nessie/client-core'
import { FinanceDebtAdjustmentProposalSchema, type FinanceDebtAdjustmentProposal } from '@nessie/schemas/finance-native-transport'
import { useTranslation } from 'react-i18next'
import { useFinanceClientResolution } from '../../../../facades/finance-clients/hooks'
import { sameFinanceReference } from '../../../../facades/finance-clients/model'
import { invoiceDisputeParts } from '../../../../facades/finance-native-documents/disputes'
import { nativeDocumentDate, nativeDocumentMoney } from '../../../../facades/finance-native-documents/model'
import { useFinanceProposalReview } from '../../../../facades/finance-proposals'
import { withQueryParams } from '../../../../lib/url'
import { FinanceProposalDecision, FinanceProposalStatus } from '../FinanceProposalDecision'
import { FinanceKeyValueList, FinanceProposalSection } from '../FinanceProposalSection'
import type { FinanceNativeDocumentActionContext } from './FinanceNativeDocumentPage'

const actionLabels = {
  'dispute.record': 'disputes.record',
  'dispute.resolve': 'disputes.resolve',
  'association.remap': 'filters.reviewed_association',
} as const
type Document = FinanceNativeDocumentActionContext['document']
type Review = FinanceDebtAdjustmentProposal['review']

function ClientName({ reference }: { reference: Document['economicDebtor'] }) {
  const { data } = useFinanceClientResolution(reference, reference.authorityBindingId)
  return <span className="grid min-w-0">
    {data?.client.displayName ? <bdi>{data.client.displayName}</bdi> : null}
    <bdi className="text-sm text-[color:var(--tx2)]">{reference.nativeRecordId}</bdi>
  </span>
}

function ReviewFacts({ review, document }: { review: Review; document: Document }) {
  const { t, i18n } = useTranslation('financeNativeDocuments')
  const { t: version } = useTranslation('commsOutbox')
  if (review.action === 'association.remap') return <>
    <p>{t('help.association')}</p>
    <dl className="flex flex-wrap gap-x-4 gap-y-2">
      <div><dt>{version('history.version', { version: review.previous.revision })}</dt>
        <dd><ClientName reference={review.previous.client} /></dd></div>
      <div><dt>{version('history.version', { version: review.previous.revision + 1 })}</dt>
        <dd><ClientName reference={review.target} /></dd></div>
    </dl>
  </>
  if (document.kind !== 'invoice') return null
  const parts = invoiceDisputeParts(document)
  const components = review.action === 'dispute.record' ? review.components : review.original.components
  return <>
    {review.action === 'dispute.resolve' ? <p>{t('disputes.resolveReason', { reason: review.original.reason })}</p> : null}
    <FinanceKeyValueList items={[
      { label: t('disputes.date'), value: nativeDocumentDate(review.effectiveDate, i18n.language) },
      { label: t('disputes.reference'), value: review.evidence.reference, bdi: true },
      ...components.map(part => {
        const original = parts.find(candidate => candidate.lineId === part.lineId
          && candidate.kind === part.kind && candidate.componentId === part.componentId)
        const amount = nativeDocumentMoney(part.money, i18n.language)
        const line = original?.description ?? part.lineId
        const label = part.kind === 'net' ? t('disputes.netPart', { line, amount })
          : original?.taxRate ? t('disputes.taxPart', { line, rate: original.taxRate, amount })
            : t('disputes.taxPartWithoutRate', { line, amount })
        return {
          key: JSON.stringify([part.lineId, part.kind, part.componentId]),
          label: t('disputes.amount'), value: label, bdi: true, fullWidth: true, srOnlyLabel: true,
        }
      }),
    ]} />
  </>
}

export function DocumentDebtProposals({ document, snapshot, canUse, proposalId, canDecide, onCompleted }: {
  document: Document; snapshot: FinanceNativeDocumentActionContext['snapshot']; canUse: () => boolean
  proposalId?: string; canDecide: (action: Review['action']) => boolean; onCompleted: (id: string) => void
}) {
  const { t, i18n } = useTranslation('financeNativeDocuments')
  const { t: approval } = useTranslation('channels')
  const { ledgerId } = snapshot
  const proposals = useFinanceProposalReview({
    key: ['debt-adjustment-proposals', ledgerId, document.kind, document.id], proposalId,
    listPath: withQueryParams('/api/v1/finance/native/debt-adjustments/proposals', {
      ledgerId, documentId: document.id, documentKind: document.kind,
    }),
    schema: FinanceDebtAdjustmentProposalSchema,
    matches: ({ review }) => review.ledgerId === ledgerId && review.document.id === document.id
      && review.document.kind === document.kind && review.document.evidenceHash === document.evidenceHash
      && sameFinanceReference(review.document.debtor, document.economicDebtor),
    onCompleted: row => onCompleted(row.id),
  })
  const active = () => canUse() && proposals.canUse()
  const pending = proposals.data?.some(row => row.status === 'pending')
  return <FinanceProposalSection
    title={pending ? approval('child.approvalGate.needsApproval') : t('recovery.title')}
    proposals={proposals}
    loadingMessage={t('states.pending')}
    retryLabel={t('retry')}
    errorMessage={err => t(err instanceof ApiClientError && err.status === 409 ? 'disputes.changed' : 'states.unavailable')}
  >
    {rows => rows.map(row => <section key={row.id} className="grid gap-3">
      <h3 className="font-medium">{t(actionLabels[row.review.action])}</h3>
      <FinanceProposalStatus status={row.status} expiresAt={row.expiresAt} />
      <FinanceKeyValueList items={[
        { label: t('documentDate'), value: nativeDocumentDate(row.review.document.issueDate, i18n.language) },
        { label: t('customer'), value: document.content.billTo.commercial.legalName?.value ?? t('missingName'), bdi: true },
        { label: t('disputes.reason'), value: row.review.reason, bdi: true },
      ]} />
      <ReviewFacts review={row.review} document={document} />
      {row.status === 'pending' ? <FinanceProposalDecision
        approveLabel={row.review.action === 'association.remap'
          ? approval('child.approvalGate.approve') : t(actionLabels[row.review.action])}
        canApprove={canDecide(row.review.action)} saving={proposals.saving} canUse={active}
        decide={decision => { void proposals.decide(row, decision) }} /> : null}
    </section>)}
  </FinanceProposalSection>
}
