import { useMemo } from 'react'
import { useLocation, useParams } from 'react-router-dom'
import { useTranslation } from 'react-i18next'
import { FinanceNativeIssuerPage } from '../native-issuer'
import { FinanceNativeDocumentInventory, FinanceNativeDocumentPage } from '../native-documents'
import { DocumentDisputes } from '../native-documents/DocumentDisputes'
import { FinanceNativeSettlementInventory, FinanceNativeSettlementPage } from '../native-settlements'
import { FinanceNativeCreditSettlements } from '../native-settlements/FinanceNativeSettlementPage'
import { useSettlementBinding } from '../../../../facades/finance-native-settlements/provider'
import { FinanceNativeCreditAction } from '../native-actions'
import { FinanceNativePreparationPage } from '../native-preparations/FinanceNativePreparationPage'
import { FinanceNativePreparationInventory } from '../native-preparations/FinanceNativePreparationInventory'
import { PreparationDoorway } from '../native-preparations/PreparationDoorway'
import { DocumentProposals } from '../native-preparations/DocumentProposals'
import { preparationInventoryPath, preparationPath } from '../../../../facades/finance-native-preparations/api'
import { useFinancePageAdmission } from '../../../../facades/finance-page-read'
import { hasNativeAction, useFinanceNativeHomeContext } from '../../../../facades/finance-native-summary/reads'
import { createFinanceNativeDocumentsHttpReader } from '../../../../facades/finance-native-summary/document-reader'
import { nativeSummaryFilter } from '../../../../facades/finance-native-summary/model'
import { financeNativeRouteFilter } from '../../../../facades/finance-native-summary/routes'
import { NativeDocumentSnapshotSchema } from '../../../../facades/finance-native-documents/contracts'
import { useApiClient } from '../../../../providers/ApiClientProvider'
import { FinanceNativeIdSchema } from '@nessie/schemas'
import { ScreenHeader } from '../../../shared/ScreenHeader'
import { PageBody } from '../../../shared/PageBody'
import { useOpenRoute } from '../../../../navigation/useOpenRoute'
import { useFinanceNativeIntegration } from './integration'

const SnapshotTimes = NativeDocumentSnapshotSchema.omit({ ledgerId: true })

/** Actual owner-10 reader/slot contracts; no second document implementation. */
export const FinanceNativeRoute = () => {
  const params = useParams()
  const { pathname, search } = useLocation()
  const admission = useFinancePageAdmission()
  const settlementList = pathname === '/finance/live/settlements'
  const settlementId = params.settlementId
  const context = useFinanceNativeHomeContext(!settlementList && !settlementId)
  const ports = useFinanceNativeIntegration()
  const settlementBinding = useSettlementBinding()
  const api = useApiClient()
  const reader = useMemo(() => createFinanceNativeDocumentsHttpReader(api, ports.documentOperation),
    [api, ports.documentOperation])
  const { t } = useTranslation('financeNativeSummary')
  const open = useOpenRoute()
  const filter = financeNativeRouteFilter(search, admission.organizationId, admission.teamId)
  const documentId = params.documentId
  const preparationId = params.preparationId
  const kind = pathname.startsWith('/finance/live/credits') ? 'credit' : 'invoice'
  const preparations = pathname === preparationInventoryPath(kind) || Boolean(preparationId)
  const resourceType = kind === 'invoice' ? 'finance_invoice' : 'finance_credit'
  const mayViewPreparations = Boolean(context.data && hasNativeAction(context.data, { resourceType, action: 'view' }))
  const query = new URLSearchParams(search)
  const ledgerId = context.data && context.canUse() ? context.data.ledger?.id : undefined
  const snapshotTimes = SnapshotTimes.safeParse({
    ...(query.has('throughSequence') ? { throughSequence: query.get('throughSequence') } : {}),
    ...(query.has('knownThrough') ? { knownThrough: query.get('knownThrough') } : {}),
    ...(query.has('effectiveThrough') ? { effectiveThrough: query.get('effectiveThrough') } : {}) })
  const draftId = query.get('draftId')
  const originalInvoiceId = query.get('originalInvoiceId')
  const origin = draftId ? { draftId } : originalInvoiceId ? { originalInvoiceId } : undefined
  const badOrigin = (query.has('draftId') && (kind !== 'invoice' || !FinanceNativeIdSchema.safeParse(draftId).success))
    || (query.has('originalInvoiceId') && (kind !== 'credit' || !FinanceNativeIdSchema.safeParse(originalInvoiceId).success))
    || Boolean(origin && (!preparations || preparationId))
  const debtProposals = query.getAll('debtProposal')
  const badDebtProposal = debtProposals.length > 1 || debtProposals.length === 1
    && (!documentId || preparations || !FinanceNativeIdSchema.safeParse(debtProposals[0]).success)
  const invalid = filter.state === 'invalid' || badDebtProposal
    || (documentId && !FinanceNativeIdSchema.safeParse(documentId).success)
    || (settlementId && !FinanceNativeIdSchema.safeParse(settlementId).success)
    || Boolean(preparationId && !FinanceNativeIdSchema.safeParse(preparationId).success) || badOrigin
    || (preparations && (filter.state !== 'team' || ['throughSequence', 'knownThrough', 'effectiveThrough', 'limit'].some(key => query.has(key))))
    || query.getAll('draftId').length > 1 || query.getAll('originalInvoiceId').length > 1
    || query.has('ledgerId') || ['throughSequence', 'knownThrough', 'effectiveThrough', 'cursor', 'limit', 'page'].some(key => query.getAll(key).length > 1)
  const missing = (state: string) => <>
    <ScreenHeader title={t('title')} onBack={() => { void open('/finance') }} />
    <PageBody><p role="status">{t('state.' + state)}</p></PageBody>
  </>
  if (!admission.enabled || invalid || !snapshotTimes.success) return missing(admission.enabled ? 'invalid' : 'denied')
  if (pathname === '/finance/live/issuer') return ports.issuer
    ? <FinanceNativeIssuerPage key={admission.identity} {...ports.issuer} /> : missing('unavailable')
  const client = filter.state === 'client' ? filter.client : undefined
  if (settlementList) return ports.settlementInventory
    ? <FinanceNativeSettlementInventory key={admission.identity + search}
      {...ports.settlementInventory({ filter: client ? { basis: 'economic_debtor', client } : null })} />
    : missing('unavailable')
  if (settlementId) return ports.settlementPage
    ? <FinanceNativeSettlementPage key={admission.identity + settlementId}
      {...ports.settlementPage({ settlementId })} /> : missing('unavailable')
  if (!context.data || !context.canUse()) return missing(context.isError ? 'unavailable' : 'loading')
  if (!context.data.admittedActions.length) return missing('denied')
  if (!ledgerId) return missing('noLedger')
  const snapshot = { ledgerId, ...snapshotTimes.data }
  const exactFilter = nativeSummaryFilter(client)
  if (preparations) return !mayViewPreparations ? missing('denied') : preparationId
    ? <FinanceNativePreparationPage key={admission.identity + kind + preparationId} ledgerId={ledgerId} kind={kind}
      documentId={preparationId} canManage={hasNativeAction(context.data, { resourceType, action: 'create' })} />
    : <FinanceNativePreparationInventory key={admission.identity + kind} ledgerId={ledgerId} kind={kind}
      origin={origin} />
  const canCreateCredit = hasNativeAction(context.data, { resourceType: 'finance_credit', action: 'create' })
  const canViewCredit = hasNativeAction(context.data, { resourceType: 'finance_credit', action: 'view' })
  return documentId ? <FinanceNativeDocumentPage key={admission.identity + kind + documentId}
    reader={reader} snapshot={snapshot} kind={kind} documentId={documentId} artifacts={ports.documentArtifacts}
    renderLiveCreditAmounts={settlementBinding ? ({ document, canUse }) =>
      <FinanceNativeCreditSettlements creditId={document.id} ledgerId={ledgerId}
        canUse={() => canUse() && context.canUse()} /> : undefined}
    canDecideDebtAdjustment={action => Boolean(context.canUse() && context.data && hasNativeAction(context.data,
      { resourceType: 'finance_invoice', action: action === 'association.remap' ? 'assign' : 'edit' }))}
    renderDisputes={({ document, firstEffectiveDate, canUse }) => <DocumentDisputes invoice={document}
      firstEffectiveDate={firstEffectiveDate} canUse={canUse} canEditInvoice={() => Boolean(context.canUse()
        && context.data && hasNativeAction(context.data, { resourceType: 'finance_invoice', action: 'edit' }))} />}
    renderActions={kind === 'invoice' ? action => <>
      {canViewCredit ? <DocumentProposals ledgerId={ledgerId} subjectId={action.document.id} stage="creditPrepare"
        canApprove={canCreateCredit} onCompleted={id => { if (id && action.canUse() && context.canUse())
          void open(preparationPath('credit', id)) }} /> : null}
      {canCreateCredit && !FinanceNativeIdSchema.safeParse(query.get('proposal')).success
        ? <FinanceNativeCreditAction ledgerId={action.snapshot.ledgerId}
        invoiceId={action.document.id} gateway={ports.creditGateway}
        beforeOpen={async () => { if (!action.canUse() || !context.canUse()) throw new Error('Retired native credit doorway') }}
        onRecorded={id => { if (action.canUse() && context.canUse()) void open(preparationPath('credit', id)) }}
        onConfigureIssuer={() => { if (action.canUse()) void open('/finance/live/issuer') }} /> : null}
      {canViewCredit ? <PreparationDoorway kind="credit" origin={{ originalInvoiceId: action.document.id }}
        canUse={() => action.canUse() && context.canUse()} /> : null}
    </> : undefined} />
    : <FinanceNativeDocumentInventory key={admission.identity + kind + search} reader={reader} snapshot={snapshot}
      kind={kind} preparations={mayViewPreparations && !exactFilter} filter={exactFilter} filterContext={<p>{t('clientFilter')}</p>} />
}
