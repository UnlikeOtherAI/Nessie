import { invoicePanel } from '../native-summary/invoice-stage'
import type { ReactNode } from 'react'
import type { PageHeaderAction } from '../../../shared/ResponsivePageHeader'
import { useSearchParams } from 'react-router-dom'
import { useTranslation } from 'react-i18next'
import type { NativeActionKind } from '../../../../facades/finance-native-actions/contracts'
import type { FinanceTableModel } from '../../../../lib/interface/catalogue.generated'
import { useFinancePageRead } from '../../../../facades/finance-page-read'
import { listPreparations, preparationPath, type PreparationOrigin } from '../../../../facades/finance-native-preparations/api'
import { nativeDocumentPath } from '../../../../facades/finance-native-documents/model'
import { pagedListParamNames, trailForwardParams, trailBackwardParams, firstPageParams } from '../../../../facades/pagination/cursor-trail'
import { useApiClient } from '../../../../providers/ApiClientProvider'
import { useOpenRoute } from '../../../../navigation/useOpenRoute'
import { Icon } from '../../../primitives/icons'
import { FinanceFilterHeader } from '../FinanceFilterHeader'
import { PageBody, PageFooter } from '../../../shared/PageBody'
import { PaginationFooter } from '../../../shared/PaginationFooter'
import { FinanceDataTable } from '../FinanceDataTable'

const names = pagedListParamNames('')
const validCursor = (value: string) => value.length <= 4096 && /^[a-zA-Z0-9_-]+$/.test(value)
const size = 25

export function FinanceNativePreparationInventory({ ledgerId, kind, origin, views, createAction,
  storageError, pendingOnly = false }: {
  ledgerId: string; kind: NativeActionKind; origin?: PreparationOrigin; pendingOnly?: boolean
  views?: ReactNode; createAction?: PageHeaderAction; storageError?: ReactNode
}) {
  const { t } = useTranslation('financeNativeActions')
  const { t: documents } = useTranslation('financeNativeDocuments')
  const [params, setParams] = useSearchParams()
  const api = useApiClient()
  const open = useOpenRoute()
  const cursor = params.get('cursor') ?? undefined
  const page = Number(params.get('page') ?? '0')
  const trail = params.getAll('trail')
  const valid = Number.isSafeInteger(page) && page >= 0 && page <= 10000
    && (page === 0 ? !cursor && !trail.length : Boolean(cursor && validCursor(cursor))
      && trail.length === page - 1 && trail.every(validCursor))
  const query = useFinancePageRead(['native-preparations', ledgerId, kind, origin, cursor, pendingOnly], () =>
    listPreparations(api, ledgerId, kind, origin, cursor, size, pendingOnly ? 'prepared' : undefined), valid)
  const { t: finance } = useTranslation('finance')
  const title = t('preparation.inventory')
  const data = query.data
  const table: FinanceTableModel = { title, emptyLabel: t('preparation.empty'),
    columns: [{ id: 'number', label: t('preparation.number'), numeric: false },
      { id: 'state', label: t('preparation.status'), numeric: false }],
    rows: data?.preparations.map(item => ({ id: item.documentId,
      cells: [item.number, t('preparation.states.' + item.state)],
      openLabel: t('preparation.detailTitle', { number: item.number }) })) ?? [] }
  return <div className="flex h-full min-h-0 min-w-0 flex-col">
    <FinanceFilterHeader count={Number(Boolean(origin))} filters={origin && <p>{'draftId' in origin
      ? finance('drafts.title') : finance('menu.invoices')}: {'draftId' in origin ? origin.draftId : origin.originalInvoiceId}</p>}
      onClear={() => setParams(current => {
        const next = firstPageParams(current, names)
        next.delete('draftId')
        next.delete('originalInvoiceId')
        return next
      })} actions={createAction ? [createAction] : []} title={views ? finance('menu.invoices') : title} leading={<Icon name="fileText" size="lg" />} onBack={() => {
      const target = origin && 'draftId' in origin ? '/finance/live/drafts/' + encodeURIComponent(origin.draftId)
        : origin && 'originalInvoiceId' in origin ? nativeDocumentPath('invoice', origin.originalInvoiceId)
          : nativeDocumentPath(kind)
      void open(target)
    }} />
    <PageBody>
      {views}
      <div className="grid min-w-0 gap-4" {...(views ? invoicePanel('prepared') : {})}>
        {storageError}
        {!valid || query.isError ? <>
          <p role="alert">{t('preparation.unavailable')}</p>
          <button type="button" className="admin-button admin-button-secondary min-h-11" onClick={() => {
            if (valid) query.refetch()
            else setParams(current => firstPageParams(current, names))
          }}>{t('reload')}</button>
        </> : data ? <div data-nessie-private><FinanceDataTable model={table} onOpen={id => {
          if (query.canUse()) void open(preparationPath(kind, id))
        }} /></div> : <p role="status">{t('loading')}</p>}
      </div>
    </PageBody>
    {data ? <PageFooter><PaginationFooter showPageSize={false} pageSize={size}
      onPageSizeChange={() => undefined} page={page} canPrevious={page > 0} canNext={Boolean(data.nextCursor)}
      pageCount={page + (data.nextCursor ? 2 : 1)} label={documents('onPage', { count: data.preparations.length })}
      positionLabel={documents('page', { page: page + 1 })} onPageChange={next => {
        if (!query.canUse() || Math.abs(page - next) !== 1) return
        if (next > page && data.nextCursor) setParams(current => trailForwardParams(current, names,
          { cursor: data.nextCursor!, page: next }))
        else if (next < page) setParams(current => trailBackwardParams(current, names, page))
      }} /></PageFooter> : null}
  </div>
}
