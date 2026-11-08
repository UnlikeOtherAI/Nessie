import type { ReactNode } from 'react'
import { useSearchParams } from 'react-router-dom'
import { useTranslation } from 'react-i18next'
import { useFinancePageAdmission } from '../../../../facades/finance-page-read'
import { useNativeDocumentInventory } from '../../../../facades/finance-native-documents/reads'
import { NativeDocumentSnapshotSchema, NativeDocumentFilterSchema, type FinanceNativeDocumentsReader,
  type NativeDocumentKind, type NativeDocumentSnapshot, type NativeDocumentFilter } from
  '../../../../facades/finance-native-documents/contracts'
import { nativeDocumentDate, nativeDocumentMoney, nativeDocumentPath, nativeDocumentFailure } from
  '../../../../facades/finance-native-documents/model'
import { usePageSizePreference } from '../../../../facades/pagination/usePageSizePreference'
import { validPageSize } from '../../../../facades/pagination/page-size-preference'
import { firstPageParams, pagedListParamNames, trailForwardParams, trailBackwardParams } from
  '../../../../facades/pagination/cursor-trail'
import { useOpenRoute } from '../../../../navigation/useOpenRoute'
import { ScreenHeader } from '../../../shared/ScreenHeader'
import { PageBody, PageFooter } from '../../../shared/PageBody'
import { PaginationFooter } from '../../../shared/PaginationFooter'
import { DataTable } from '../../../shared/DataTable'
import { Icon } from '../../../primitives/icons'
import { FinanceHelpLayout } from '../FinanceHelpLayout'
import { DocumentCoverage, DocumentHelp } from './DocumentCoverage'
import { DocumentState } from './DocumentState'

export type FinanceNativeDocumentInventoryProps = { reader: FinanceNativeDocumentsReader; kind: NativeDocumentKind;
  snapshot: NativeDocumentSnapshot; filter?: NativeDocumentFilter | null; filterContext?: ReactNode }
const names = pagedListParamNames('')
export const FinanceNativeDocumentInventory = ({ reader, kind, snapshot,
  filter = null, filterContext }: FinanceNativeDocumentInventoryProps) => {
  const { t, i18n } = useTranslation('financeNativeDocuments')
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
  const reset = () => setParams(current => firstPageParams(current, names))
  return <FinanceHelpLayout screenId={'native-' + kind + '-inventory'} help={<DocumentHelp kind={kind} />}>
    <div className="flex h-full min-h-0 min-w-0 flex-col" data-finance-native-inventory={kind}>
      <ScreenHeader title={t(kind + '.inventory')} leading={<Icon name="fileText" size="lg" />} wrapTitle
        onBack={() => { void open('/finance') }} />
      <PageBody className="[overflow-wrap:anywhere]">
        {filter ? filterContext : null}
        <p>{t(filter ? 'filters.' + filter.basis : 'filters.all')}</p>
        {filter ? <button type="button" className="admin-button admin-button-secondary admin-button-wrap min-h-11"
          onClick={() => { void open(nativeDocumentPath(kind)) }}>{t('filters.clear')}</button> : null}
        {data ? <DocumentCoverage point={data.snapshot} /> : null}
        {state ? <DocumentState state={state} retry={state === 'invalidRoute' ? reset : query.refetch} /> : data ?
          <div data-nessie-private><DataTable expandable={false} label={t(kind + '.inventory')} rows={data.page.documents}
            rowKey={document => document.id} layout="fixed" stackBelowSm empty={t(filter ? 'empty.filtered' : 'empty.' + kind)}
            onRowClick={document => { if (query.canUse())
              void open(nativeDocumentPath(kind, document.id, data.snapshot)) }}
            rowActionLabel={document => t('openDocument', { number: document.number })} columns={[
              { key: 'document', header: t('document'), render: document => <span className="break-words">
                <strong>{document.number}</strong><br />
                {document.content.billTo.commercial.legalName?.value ?? t('missingName')}</span> },
              { key: 'date', header: t('documentDate'), render: document => nativeDocumentDate(document.issueDate, i18n.language) },
              { key: 'gross', header: t(kind + '.gross'), render: document => nativeDocumentMoney({
                currency: document.calculation.currency, amount: document.calculation.grossAmount }, i18n.language) },
            ]} /></div> : null}
        {data ? <p className="text-sm text-[color:var(--tx2)]">{t('coverage.page')}</p> : null}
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
  </FinanceHelpLayout>
}
