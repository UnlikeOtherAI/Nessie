import { invoicePanel } from '../native-summary/invoice-stage'
import { FinanceClientFilterHeader } from '../FinanceClientFilterHeader'
import type { PageHeaderAction } from '../../../shared/ResponsivePageHeader'
import type { ReactNode } from 'react'
import { useSearchParams } from 'react-router-dom'
import { useTranslation } from 'react-i18next'
import { useFinancePageAdmission } from '../../../../facades/finance-page-read'
import { useNativeDocumentInventory } from '../../../../facades/finance-native-documents/reads'
import { NativeDocumentSnapshotSchema, NativeDocumentFilterSchema, type FinanceNativeDocumentsReader,
  type NativeDocumentKind, type NativeDocumentSnapshot, type NativeDocumentFilter } from
  '../../../../facades/finance-native-documents/contracts'
import { nativeDocumentPath, nativeDocumentFailure } from
  '../../../../facades/finance-native-documents/model'
import { preparationInventoryPath } from '../../../../facades/finance-native-preparations/api'
import { usePageSizePreference } from '../../../../facades/pagination/usePageSizePreference'
import { validPageSize } from '../../../../facades/pagination/page-size-preference'
import { firstPageParams, pagedListParamNames, trailForwardParams, trailBackwardParams } from
  '../../../../facades/pagination/cursor-trail'
import { useOpenRoute } from '../../../../navigation/useOpenRoute'
import { PageBody, PageFooter } from '../../../shared/PageBody'
import { PaginationFooter } from '../../../shared/PaginationFooter'
import { FinanceDataTable } from '../FinanceDataTable'
import { nativeDocumentsTable } from '../../../../facades/finance-native-documents/presentation'
import { Icon } from '../../../primitives/icons'
import { DocumentCoverage } from './DocumentCoverage'
import { DocumentState } from './DocumentState'

export type FinanceNativeDocumentInventoryProps = { reader: FinanceNativeDocumentsReader; kind: NativeDocumentKind;
  snapshot: NativeDocumentSnapshot; filter?: NativeDocumentFilter | null; filterContext?: ReactNode;
  views?: ReactNode; createAction?: PageHeaderAction; storageError?: ReactNode; preparations?: boolean }
const names = pagedListParamNames('')
export const FinanceNativeDocumentInventory = ({ reader, kind, snapshot,
  filter = null, filterContext, preparations, views, createAction, storageError,
}: FinanceNativeDocumentInventoryProps) => {
  const { t, i18n } = useTranslation('financeNativeDocuments')
  const { t: actions } = useTranslation('financeNativeActions')
  const admission = useFinancePageAdmission(); const open = useOpenRoute()
  const [params, setParams] = useSearchParams()
  const [preferredSize, saveSize] = usePageSizePreference('finance-native-documents-' + kind, { maxPageSize: 100 })
  const size = validPageSize(params.get('limit'), 100) ?? preferredSize
  const cursor = params.get('cursor') ?? undefined
  const page = Number(params.get('page') ?? '0')
  const trail = params.getAll('trail')
  const validCursor = (value: string) => value.length <= 4096 && /^[A-Za-z0-9_-]+$/.test(value)
  const valid = NativeDocumentSnapshotSchema.safeParse(snapshot).success
    && (filter === null || NativeDocumentFilterSchema.safeParse(filter).success)
    && Number.isSafeInteger(page) && page >= 0 && page <= 10000
    && (page === 0 ? !cursor && trail.length === 0 : Boolean(cursor && validCursor(cursor))
      && trail.length === page - 1 && trail.every(validCursor))
    && (!params.has('limit') || validPageSize(params.get('limit'), 100) !== undefined)
  const query = useNativeDocumentInventory(reader, { snapshot, kind, filter, limit: size,
    ...(cursor ? { cursor } : {}) }, valid)
  const state = !admission.enabled ? 'denied' : !valid ? 'invalidRoute' : query.isError
    ? nativeDocumentFailure(query.error) : !query.data ? 'pending' : null
  const data = query.data
  const liveCredit = kind === 'credit' && !snapshot.throughSequence && !snapshot.knownThrough && !snapshot.effectiveThrough
  const reset = () => setParams(current => firstPageParams(current, names))
  return <div className="flex h-full min-h-0 min-w-0 flex-col" data-finance-native-inventory={kind}>
    <FinanceClientFilterHeader available={admission.enabled} applied={Boolean(filter)}
      onChoose={client => setParams(current => {
        const next = firstPageParams(current, names)
        next.set('client', JSON.stringify(client))
        return next
      })}
      onClear={() => setParams(current => {
        const next = firstPageParams(current, names)
        next.delete('client')
        return next
      })} context={filter ? <>{filterContext}<p>{t('filters.' + filter.basis)}</p></> : null}
      title={t(kind + '.inventory')} leading={<Icon name="fileText" size="lg" />} wrapTitle
      onBack={() => { void open('/finance') }} actions={[...(createAction ? [createAction] : []), ...(preparations && !views && query.canUse() ? [
        { id: 'preparations', label: actions('preparation.inventory'), priority: 10,
          onSelect: () => { if (query.canUse()) void open(preparationInventoryPath(kind)) } },
      ] : [])]} />
    <PageBody className="[overflow-wrap:anywhere]">
      {views}
      <div className="grid min-w-0 gap-4" {...(views ? invoicePanel('issued') : {})}>
        {storageError}
        {data ? <DocumentCoverage point={data.snapshot} /> : null}
        {state ? <DocumentState state={state} retry={state === 'invalidRoute' ? reset : query.refetch} /> : data ?
          <div data-nessie-private><FinanceDataTable model={nativeDocumentsTable(kind, data.page.documents,
            Boolean(filter), i18n.language, t)} onOpen={id => { if (query.canUse())
              void open(nativeDocumentPath(kind, id, liveCredit ? undefined : data.snapshot)) }} /></div> : null}
        {data ? <p className="text-sm text-[color:var(--tx2)]">{t('coverage.page')}</p> : null}
      </div>
    </PageBody>
    {!state && data ? <PageFooter><PaginationFooter canNext={Boolean(data.nextCursor)} canPrevious={page > 0}
      label={t('onPage', { count: data.page.documents.length })} positionLabel={t('page', { page: page + 1 })}
      page={page} pageCount={page + (data.nextCursor ? 2 : 1)} pageSize={size} maxPageSize={100}
      onPageSizeChange={next => { if (!query.canUse()) return; saveSize(next)
        setParams(current => { const updated = firstPageParams(current, names); updated.set('limit', String(next)); return updated })
      }} onPageChange={next => {
        if (!query.canUse() || Math.abs(next - page) !== 1) return
        if (next > page && data.nextCursor) setParams(current => trailForwardParams(current, names,
          { cursor: data.nextCursor!, page: next }))
        else if (next < page) setParams(current => trailBackwardParams(current, names, page))
      }} /></PageFooter> : null}
  </div>
}
