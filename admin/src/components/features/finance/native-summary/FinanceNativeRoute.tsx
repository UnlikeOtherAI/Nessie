import { useMemo } from 'react'
import { useLocation, useParams } from 'react-router-dom'
import { useTranslation } from 'react-i18next'
import { FinanceNativeIssuerPage } from '../native-issuer'
import { FinanceNativeDocumentInventory, FinanceNativeDocumentPage } from '../native-documents'
import { DocumentDisputes } from '../native-documents/DocumentDisputes'
import { FinanceNativeSettlementInventory, FinanceNativeSettlementPage } from '../native-settlements'
import { FinanceNativeCreditAction } from '../native-actions'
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

/** Actual owner-10 reader/slot contracts; no second document implementation. */
export const FinanceNativeRoute = () => {
  const params = useParams()
  const { pathname, search } = useLocation()
  const admission = useFinancePageAdmission()
  const context = useFinanceNativeHomeContext()
  const ports = useFinanceNativeIntegration()
  const api = useApiClient()
  const reader = useMemo(() => createFinanceNativeDocumentsHttpReader(api, ports.documentOperation),
    [api, ports.documentOperation])
  const { t } = useTranslation('financeNativeSummary')
  const open = useOpenRoute()
  const filter = financeNativeRouteFilter(search, admission.organizationId, admission.teamId)
  const documentId = params.documentId
  const settlementId = params.settlementId
  const query = new URLSearchParams(search)
  const ledgerId = context.data && context.canUse() ? context.data.ledger?.id : undefined
  const snapshotResult = NativeDocumentSnapshotSchema.safeParse({ ledgerId,
    ...(query.has('throughSequence') ? { throughSequence: query.get('throughSequence') } : {}),
    ...(query.has('knownThrough') ? { knownThrough: query.get('knownThrough') } : {}),
    ...(query.has('effectiveThrough') ? { effectiveThrough: query.get('effectiveThrough') } : {}) })
  const invalid = filter.state === 'invalid' || (documentId && !FinanceNativeIdSchema.safeParse(documentId).success)
    || (settlementId && !FinanceNativeIdSchema.safeParse(settlementId).success)
    || query.has('ledgerId') || ['throughSequence', 'knownThrough', 'effectiveThrough', 'cursor', 'limit', 'page'].some(key => query.getAll(key).length > 1)
  const missing = (state: string) => <>
    <ScreenHeader title={t('title')} onBack={() => { void open('/finance') }} />
    <PageBody><p role="status">{t('state.' + state)}</p></PageBody>
  </>
  if (!admission.enabled || invalid) return missing(admission.enabled ? 'invalid' : 'denied')
  if (pathname === '/finance/live/issuer') return ports.issuer
    ? <FinanceNativeIssuerPage key={admission.identity} {...ports.issuer} /> : missing('unavailable')
  if (!context.data || !context.canUse()) return missing(context.isError ? 'unavailable' : 'loading')
  if (!context.data.admittedActions.length) return missing('denied')
  if (!ledgerId) return missing('noLedger')
  if (!snapshotResult.success) return missing('invalid')
  const snapshot = snapshotResult.data
  const client = filter.state === 'client' ? filter.client : undefined
  const exactFilter = nativeSummaryFilter(client)
  if (pathname === '/finance/live/settlements') return ports.settlementInventory
    ? <FinanceNativeSettlementInventory key={admission.identity + search}
      {...ports.settlementInventory({ ledgerId,
        filter: client ? { basis: 'economic_debtor', client } : null })} /> : missing('unavailable')
  if (settlementId) return ports.settlementPage
    ? <FinanceNativeSettlementPage key={admission.identity + settlementId}
      {...ports.settlementPage({ ledgerId, settlementId })} /> : missing('unavailable')
  const kind = pathname.startsWith('/finance/live/credits') ? 'credit' : 'invoice'
  return documentId ? <FinanceNativeDocumentPage key={admission.identity + kind + documentId}
    reader={reader} snapshot={snapshot} kind={kind} documentId={documentId} artifacts={ports.documentArtifacts}
    renderDisputes={({ document, firstEffectiveDate, canUse }) => <DocumentDisputes invoice={document}
      firstEffectiveDate={firstEffectiveDate} canUse={canUse} canEditInvoice={() => Boolean(context.canUse()
        && context.data && hasNativeAction(context.data, { resourceType: 'finance_invoice', action: 'edit' }))} />}
    renderActions={kind === 'invoice' ? action => <FinanceNativeCreditAction ledgerId={action.snapshot.ledgerId}
      invoiceId={action.document.id} gateway={ports.creditGateway}
      beforeOpen={async () => { if (!action.canUse()) throw new Error('Retired native credit doorway') }}
      onConfigureIssuer={() => { if (action.canUse()) void open('/finance/live/issuer') }} /> : undefined} />
    : <FinanceNativeDocumentInventory key={admission.identity + kind + search} reader={reader} snapshot={snapshot}
      kind={kind} filter={exactFilter} filterContext={<p>{t('clientFilter')}</p>} />
}
