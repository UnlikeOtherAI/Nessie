import type { ReactNode } from 'react'
import { useTranslation } from 'react-i18next'
import {
  NativeDocumentFilterSchema, NativeDocumentSnapshotSchema, type FinanceNativeDocumentsReader,
  type NativeDocumentFilter, type NativeDocumentKind, type NativeDocumentSnapshot,
} from '../../../../facades/finance-native-documents/contracts'
import { nativeDocumentFailure, nativeDocumentPath } from '../../../../facades/finance-native-documents/model'
import { nativeDocumentsTable } from '../../../../facades/finance-native-documents/presentation'
import { useNativeDocumentInventory } from '../../../../facades/finance-native-documents/reads'
import { preparationInventoryPath } from '../../../../facades/finance-native-preparations/api'
import { useFinancePageAdmission } from '../../../../facades/finance-page-read'
import { firstPageParams } from '../../../../facades/pagination/cursor-trail'
import { validPageSize } from '../../../../facades/pagination/page-size-preference'
import { usePageSizePreference } from '../../../../facades/pagination/usePageSizePreference'
import { useOpenRoute } from '../../../../navigation/useOpenRoute'
import { Icon } from '../../../primitives/icons'
import { PageFooter } from '../../../shared/PageBody'
import { PaginationFooter } from '../../../shared/PaginationFooter'
import type { PageHeaderAction } from '../../../shared/ResponsivePageHeader'
import { FinanceClientFilterHeader } from '../FinanceClientFilterHeader'
import { FinanceDataTable } from '../FinanceDataTable'
import { FinanceInventoryScreen, useFinanceCursorTrail } from '../FinanceInventoryScreen'
import { invoicePanel } from '../native-summary/invoice-stage'
import { DocumentCoverage, DocumentState } from './DocumentSections'

export type FinanceNativeDocumentInventoryProps = {
  reader: FinanceNativeDocumentsReader; kind: NativeDocumentKind; snapshot: NativeDocumentSnapshot
  filter?: NativeDocumentFilter | null; filterContext?: ReactNode; views?: ReactNode
  createAction?: PageHeaderAction; storageError?: ReactNode; preparations?: boolean
}

export const FinanceNativeDocumentInventory = ({
  reader, kind, snapshot, filter = null, filterContext, preparations, views, createAction, storageError,
}: FinanceNativeDocumentInventoryProps) => {
  const { t, i18n } = useTranslation('financeNativeDocuments')
  const { t: actions } = useTranslation('financeNativeActions')
  const admission = useFinancePageAdmission(); const open = useOpenRoute()
  const { cursor, names, page, params, reset, setParams, step, valid: validTrail } = useFinanceCursorTrail()
  const [preferredSize, saveSize] = usePageSizePreference('finance-native-documents-' + kind, { maxPageSize: 100 })
  const size = validPageSize(params.get('limit'), 100) ?? preferredSize
  const valid = NativeDocumentSnapshotSchema.safeParse(snapshot).success
    && (filter === null || NativeDocumentFilterSchema.safeParse(filter).success)
    && validTrail && (!params.has('limit') || validPageSize(params.get('limit'), 100) !== undefined)
  const query = useNativeDocumentInventory(
    reader,
    { snapshot, kind, filter, limit: size, ...(cursor ? { cursor } : {}) },
    valid,
  )
  const state = !admission.enabled ? 'denied' : !valid ? 'invalidRoute' : query.isError
    ? nativeDocumentFailure(query.error) : !query.data ? 'pending' : null
  const data = query.data
  const liveCredit = kind === 'credit' && !snapshot.throughSequence && !snapshot.knownThrough && !snapshot.effectiveThrough
  return <FinanceInventoryScreen
    isPrivate={false}
    dataAttr={{ 'data-finance-native-inventory': kind }}
    bodyClassName="[overflow-wrap:anywhere]"
    header={<FinanceClientFilterHeader
      available={admission.enabled} applied={Boolean(filter)}
      onChoose={client => setParams(current => { const next = firstPageParams(current, names); next.set('client', JSON.stringify(client)); return next })}
      onClear={() => setParams(current => { const next = firstPageParams(current, names); next.delete('client'); return next })}
      context={filter ? <>{filterContext}<p>{t('filters.' + filter.basis)}</p></> : null}
      title={t(kind + '.inventory')} leading={<Icon name="fileText" size="lg" />} wrapTitle
      onBack={() => { void open('/finance') }}
      actions={[...(createAction ? [createAction] : []), ...(preparations && !views && query.canUse() ? [{
        id: 'preparations', label: actions('preparation.inventory'), priority: 10,
        onSelect: () => { if (query.canUse()) void open(preparationInventoryPath(kind)) },
      }] : [])]}
    />}
    footer={!state && data ? <PageFooter><PaginationFooter
      canNext={Boolean(data.nextCursor)} canPrevious={page > 0}
      label={t('onPage', { count: data.page.documents.length })} positionLabel={t('page', { page: page + 1 })}
      page={page} pageCount={page + (data.nextCursor ? 2 : 1)} pageSize={size} maxPageSize={100}
      onPageSizeChange={next => {
        if (!query.canUse()) return; saveSize(next)
        setParams(current => { const updated = firstPageParams(current, names); updated.set('limit', String(next)); return updated })
      }}
      onPageChange={next => step(next, data.nextCursor, query.canUse)}
    /></PageFooter> : undefined}
  >
    {views}
    <div className="grid min-w-0 gap-4" {...(views ? invoicePanel('issued') : {})}>
      {storageError}
      {data ? <DocumentCoverage point={data.snapshot} /> : null}
      {state ? <DocumentState state={state} retry={state === 'invalidRoute' ? reset : query.refetch} /> : data ?
        <div data-nessie-private><FinanceDataTable
          model={nativeDocumentsTable(kind, data.page.documents, Boolean(filter), i18n.language, t)}
          onOpen={id => {
            if (query.canUse()) void open(nativeDocumentPath(kind, id, liveCredit ? undefined : data.snapshot))
          }}
        /></div> : null}
      {data ? <p className="text-sm text-[color:var(--tx2)]">{t('coverage.page')}</p> : null}
    </div>
  </FinanceInventoryScreen>
}
