import { Fragment, useState, type ReactNode } from 'react'
import { useTranslation } from 'react-i18next'
import { useSearchParams } from 'react-router-dom'
import { FinanceNativeIdSchema, type FinanceNativeDocument } from '@nessie/schemas'
import type { FinanceDebtAdjustmentProposal } from '@nessie/schemas/finance-native-transport'
import { useFinancePageAdmission } from '../../../../facades/finance-page-read'
import { useNativeDocument } from '../../../../facades/finance-native-documents/reads'
import type { IssuedInvoice } from '../../../../facades/finance-native-documents/disputes'
import { NativeDocumentSnapshotSchema, type FinanceNativeDocumentsReader, type NativeDocumentSnapshot,
  type NativeDocumentKind, type FinanceNativeDocumentArtifacts } from '../../../../facades/finance-native-documents/contracts'
import { nativeDocumentDate, nativeDocumentFailure, nativeDocumentPath, nativeSnapshot } from
  '../../../../facades/finance-native-documents/model'
import { useOpenRoute } from '../../../../navigation/useOpenRoute'
import { ScreenHeader } from '../../../shared/ScreenHeader'
import { PageBody, Section } from '../../../shared/PageBody'
import { Icon } from '../../../primitives/icons'
import { FinanceHelpLayout } from '../FinanceHelpLayout'
import { DocumentCoverage, DocumentHelp } from './DocumentCoverage'
import { DocumentState } from './DocumentState'
import { DocumentCommercial } from './DocumentCommercial'
import { DocumentAmounts } from './DocumentAmounts'
import { DocumentRecovery } from './DocumentRecovery'
import { DocumentArtifacts } from './DocumentArtifacts'
import { DocumentDebtProposals } from './DocumentDebtProposals'

export type FinanceNativeDocumentActionContext = { document: FinanceNativeDocument;
  snapshot: NativeDocumentSnapshot; canUse: () => boolean }
export type FinanceNativeDocumentPageProps = { reader: FinanceNativeDocumentsReader; kind: NativeDocumentKind;
  documentId: string; snapshot: NativeDocumentSnapshot; artifacts?: FinanceNativeDocumentArtifacts;
  canDecideDebtAdjustment?: (action: FinanceDebtAdjustmentProposal['review']['action']) => boolean;
  renderDisputes?: (context: {
    document: IssuedInvoice; firstEffectiveDate: string; canUse: () => boolean;
  }) => ReactNode;
  renderActions?: (context: FinanceNativeDocumentActionContext) => ReactNode }
export const FinanceNativeDocumentPage = ({ reader, kind, documentId, snapshot, artifacts,
  renderActions, renderDisputes, canDecideDebtAdjustment }: FinanceNativeDocumentPageProps) => {
  const { t, i18n } = useTranslation('financeNativeDocuments')
  const admission = useFinancePageAdmission(); const open = useOpenRoute()
  const [params, setParams] = useSearchParams()
  const [disputeRefresh, setDisputeRefresh] = useState(0)
  const proposal = FinanceNativeIdSchema.safeParse(params.get('debtProposal'))
  const live = !snapshot.throughSequence && !snapshot.knownThrough && !snapshot.effectiveThrough
  const valid = FinanceNativeIdSchema.safeParse(documentId).success
    && NativeDocumentSnapshotSchema.safeParse(snapshot).success
  const query = useNativeDocument(reader, { kind, documentId, snapshot }, valid)
  const state = !admission.enabled ? 'denied' : !valid ? 'invalidRoute' : query.isError
    ? nativeDocumentFailure(query.error) : !query.data ? 'pending' : null
  const detail = state ? undefined : query.data
  const document = detail?.document.value
  return <FinanceHelpLayout screenId={'native-' + kind + '-document'} help={<DocumentHelp kind={kind} />}>
    <div className="flex h-full min-h-0 min-w-0 flex-col" data-finance-native-document={kind}>
      <ScreenHeader title={document ? t(kind + '.title', { number: document.number }) : t(kind + '.detail')}
        leading={<Icon name="fileText" size="lg" />} wrapTitle onBack={() => { void open(nativeDocumentPath(kind)) }} />
      <PageBody className="[overflow-wrap:anywhere]">
        {state ? <DocumentState state={state} retry={valid ? query.refetch : undefined} /> : detail && document ?
          <div className="grid min-w-0 gap-6" data-nessie-private>
            <DocumentCoverage point={detail.coverage.point} />
            <dl className="grid gap-3 sm:grid-cols-2">
              <div><dt className="text-sm text-[color:var(--tx2)]">{t('documentDate')}</dt>
                <dd>{nativeDocumentDate(document.issueDate, i18n.language)}</dd></div>
              {kind === 'invoice' ? <div><dt className="text-sm text-[color:var(--tx2)]">{t('dueDate')}</dt>
                <dd>{detail.document.dueDate ? nativeDocumentDate(detail.document.dueDate, i18n.language) : t('missingDate')}</dd>
              </div> : null}
            </dl>
            {document.kind === 'credit' ? <Section title={t('credit.correction')}>
              <p className="whitespace-pre-wrap">{document.reason}</p>
              <button type="button" className="admin-button admin-button-secondary admin-button-wrap min-h-11 justify-self-start"
                onClick={() => { if (query.canUse()) void open(nativeDocumentPath('invoice', document.originalInvoiceId,
                  detail.coverage.point)) }}>{t('credit.original')}</button>
            </Section> : null}
            <DocumentCommercial document={document} />
            <DocumentAmounts reader={reader} detail={detail} enabled={query.canUse()} />
            {query.canUse() && live && canDecideDebtAdjustment ? <DocumentDebtProposals document={document}
              snapshot={snapshot} canUse={query.canUse} proposalId={proposal.success ? proposal.data : undefined}
              canDecide={canDecideDebtAdjustment} onCompleted={id => {
                setParams(previous => {
                  const retained = new URLSearchParams(previous)
                  retained.set('debtProposal', id)
                  return retained
                }, { replace: true })
                setDisputeRefresh(revision => revision + 1); query.refetch()
              }} /> : null}
            {query.canUse() && document.kind === 'invoice' ? <Fragment key={disputeRefresh}>
              {renderDisputes?.({ document, firstEffectiveDate: detail.document.event.effectiveAt.slice(0, 10),
                canUse: query.canUse })}
            </Fragment> : null}
            {query.canUse() && renderActions ? <div className="flex min-w-0 flex-wrap gap-3">{renderActions({ document,
              snapshot: nativeSnapshot(detail.coverage.point), canUse: query.canUse })}</div> : null}
            <DocumentArtifacts artifacts={artifacts} detail={detail} canUse={query.canUse} />
            <DocumentRecovery key={document.operationId} reader={reader} detail={detail} canUse={query.canUse} />
          </div> : null}
      </PageBody>
    </div>
  </FinanceHelpLayout>
}
