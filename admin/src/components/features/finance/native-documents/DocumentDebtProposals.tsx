import { ApiClientError } from '@nessie/client-core'
import { FinanceDebtAdjustmentProposalSchema, type FinanceDebtAdjustmentProposal } from '@nessie/schemas/finance-native-transport'
import { useTranslation } from 'react-i18next'
import { useFinanceClientResolution } from '../../../../facades/finance-clients/hooks'
import { sameFinanceReference } from '../../../../facades/finance-clients/model'
import { invoiceDisputeParts } from '../../../../facades/finance-native-documents/disputes'
import { nativeDocumentDate, nativeDocumentMoney } from '../../../../facades/finance-native-documents/model'
import { useFinanceProposalReview } from '../../../../facades/finance-proposals'
import { Section } from '../../../shared/PageBody'
import { FinanceProposalDecision, FinanceProposalStatus } from '../FinanceProposalDecision'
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
      <div>
        <dt>{version('history.version', { version: review.previous.revision })}</dt>
        <dd><ClientName reference={review.previous.client} /></dd>
      </div>
      <div>
        <dt>{version('history.version', { version: review.previous.revision + 1 })}</dt>
        <dd><ClientName reference={review.target} /></dd>
      </div>
    </dl>
  </>
  if (document.kind !== 'invoice') return null
  const parts = invoiceDisputeParts(document)
  const components = review.action === 'dispute.record' ? review.components : review.original.components
  return <>
    {review.action === 'dispute.resolve' ? <p>{t('disputes.resolveReason', { reason: review.original.reason })}</p> : null}
    <dl className="grid grid-cols-[auto_1fr] gap-x-3 gap-y-1">
      <dt>{t('disputes.date')}</dt><dd>{nativeDocumentDate(review.effectiveDate, i18n.language)}</dd>
      <dt>{t('disputes.reference')}</dt><dd><bdi>{review.evidence.reference}</bdi></dd>
      {components.map(part => {
        const original = parts.find(candidate => candidate.lineId === part.lineId
          && candidate.kind === part.kind && candidate.componentId === part.componentId)
        const amount = nativeDocumentMoney(part.money, i18n.language)
        const line = original?.description ?? part.lineId
        const label = part.kind === 'net' ? t('disputes.netPart', { line, amount })
          : original?.taxRate ? t('disputes.taxPart', { line, rate: original.taxRate, amount })
            : t('disputes.taxPartWithoutRate', { line, amount })
        return <div className="col-span-2" key={JSON.stringify([part.lineId, part.kind, part.componentId])}>
          <dt className="sr-only">{t('disputes.amount')}</dt><dd><bdi>{label}</bdi></dd>
        </div>
      })}
    </dl>
  </>
}

export function DocumentDebtProposals({ document, snapshot, canUse, proposalId, canDecide, onCompleted }: {
  document: Document; snapshot: FinanceNativeDocumentActionContext['snapshot']; canUse: () => boolean
  proposalId?: string; canDecide: (action: Review['action']) => boolean; onCompleted: (id: string) => void
}) {
  const { t, i18n } = useTranslation('financeNativeDocuments')
  const { t: approval } = useTranslation('channels')
  const { ledgerId } = snapshot
  const args = new URLSearchParams({ ledgerId, documentId: document.id, documentKind: document.kind })
  const proposals = useFinanceProposalReview({
    key: ['debt-adjustment-proposals', ledgerId, document.kind, document.id], proposalId,
    listPath: '/api/v1/finance/native/debt-adjustments/proposals?' + args, schema: FinanceDebtAdjustmentProposalSchema,
    matches: ({ review }) => review.ledgerId === ledgerId && review.document.id === document.id
      && review.document.kind === document.kind && review.document.evidenceHash === document.evidenceHash
      && sameFinanceReference(review.document.debtor, document.economicDebtor),
    onCompleted: row => onCompleted(row.id),
  })
  if (!proposals.target && !proposals.data?.length) return null
  const active = () => canUse() && proposals.canUse()
  const failure = proposals.failure?.error
  const pending = proposals.data?.some(row => row.status === 'pending')
  return <Section title={pending ? approval('child.approvalGate.needsApproval') : t('recovery.title')}>
    {proposals.isLoading && proposals.target ? <p role="status">{t('states.pending')}</p> : null}
    {proposals.failure || proposals.isError ? <div className="grid justify-items-start gap-2">
      <p role="alert">{t(failure instanceof ApiClientError && failure.status === 409
        ? 'disputes.changed' : 'states.unavailable')}</p>
      <button type="button" className="admin-button admin-button-secondary" onClick={proposals.refetch}>
        {t('retry')}</button>
    </div> : null}
    {proposals.data?.map(row => <section key={row.id} className="grid gap-3">
      <h3 className="font-medium">{t(actionLabels[row.review.action])}</h3>
      <FinanceProposalStatus status={row.status} expiresAt={row.expiresAt} />
      <dl className="grid grid-cols-[auto_1fr] gap-x-3 gap-y-1">
        <dt>{t('documentDate')}</dt><dd>{nativeDocumentDate(row.review.document.issueDate, i18n.language)}</dd>
        <dt>{t('customer')}</dt><dd><bdi>{document.content.billTo.commercial.legalName?.value ?? t('missingName')}</bdi></dd>
        <dt>{t('disputes.reason')}</dt><dd><bdi>{row.review.reason}</bdi></dd>
      </dl>
      <ReviewFacts review={row.review} document={document} />
      {row.status === 'pending' ? <FinanceProposalDecision approveLabel={row.review.action === 'association.remap'
        ? approval('child.approvalGate.approve') : t(actionLabels[row.review.action])}
        canApprove={canDecide(row.review.action)} saving={proposals.saving} canUse={active}
        decide={decision => { void proposals.decide(row, decision) }} /> : null}
    </section>)}
  </Section>
}
