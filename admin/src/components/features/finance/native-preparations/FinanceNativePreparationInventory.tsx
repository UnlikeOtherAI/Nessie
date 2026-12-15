import type { ReactNode } from 'react'
import { useTranslation } from 'react-i18next'
import type { NativeActionKind } from '../../../../facades/finance-native-actions/contracts'
import { nativeDocumentPath } from '../../../../facades/finance-native-documents/model'
import { listPreparations, preparationPath, type PreparationOrigin } from '../../../../facades/finance-native-preparations/api'
import { useFinancePageRead } from '../../../../facades/finance-page-read'
import { firstPageParams } from '../../../../facades/pagination/cursor-trail'
import type { FinanceTableModel } from '../../../../lib/interface/catalogue.generated'
import { useOpenRoute } from '../../../../navigation/useOpenRoute'
import { useApiClient } from '../../../../providers/ApiClientProvider'
import { Icon } from '../../../primitives/icons'
import { PageFooter } from '../../../shared/PageBody'
import { PaginationFooter } from '../../../shared/PaginationFooter'
import type { PageHeaderAction } from '../../../shared/ResponsivePageHeader'
import { FinanceDataTable } from '../FinanceDataTable'
import { FinanceFilterHeader } from '../FinanceFilterHeader'
import { FinanceInventoryScreen, useFinanceCursorTrail } from '../FinanceInventoryScreen'
import { FinanceReadState } from '../FinanceReadState'
import { invoicePanel } from '../native-summary/invoice-stage'

const size = 25

export function FinanceNativePreparationInventory({
  ledgerId, kind, origin, views, createAction, storageError, pendingOnly = false,
}: {
  ledgerId: string; kind: NativeActionKind; origin?: PreparationOrigin; pendingOnly?: boolean
  views?: ReactNode; createAction?: PageHeaderAction; storageError?: ReactNode
}) {
  const { t } = useTranslation('financeNativeActions')
  const { t: documents } = useTranslation('financeNativeDocuments')
  const { t: finance } = useTranslation('finance')
  const { cursor, names, page, reset, setParams, step, valid } = useFinanceCursorTrail()
  const api = useApiClient()
  const open = useOpenRoute()
  const query = useFinancePageRead(['native-preparations', ledgerId, kind, origin, cursor, pendingOnly], () =>
    listPreparations(api, ledgerId, kind, origin, cursor, size, pendingOnly ? 'prepared' : undefined), valid)
  const title = t('preparation.inventory')
  const data = query.data
  const table: FinanceTableModel = {
    title, emptyLabel: t('preparation.empty'),
    columns: [{ id: 'number', label: t('preparation.number'), numeric: false },
      { id: 'state', label: t('preparation.status'), numeric: false }],
    rows: data?.preparations.map(item => ({
      id: item.documentId, cells: [item.number, t('preparation.states.' + item.state)],
      openLabel: t('preparation.detailTitle', { number: item.number }),
    })) ?? [],
  }
  return <FinanceInventoryScreen
    isPrivate={false}
    header={<FinanceFilterHeader
      count={Number(Boolean(origin))}
      filters={origin && <p>{'draftId' in origin ? finance('drafts.title') : finance('menu.invoices')}: {'draftId' in origin ? origin.draftId : origin.originalInvoiceId}</p>}
      onClear={() => setParams(current => {
        const next = firstPageParams(current, names); next.delete('draftId'); next.delete('originalInvoiceId'); return next
      })}
      actions={createAction ? [createAction] : []}
      title={views ? finance('menu.invoices') : title}
      leading={<Icon name="fileText" size="lg" />}
      onBack={() => {
        const target = origin && 'draftId' in origin ? '/finance/live/drafts/' + encodeURIComponent(origin.draftId)
          : origin && 'originalInvoiceId' in origin ? nativeDocumentPath('invoice', origin.originalInvoiceId)
            : nativeDocumentPath(kind)
        void open(target)
      }}
    />}
    footer={data ? <PageFooter><PaginationFooter
      showPageSize={false} pageSize={size} onPageSizeChange={() => undefined}
      page={page} canPrevious={page > 0} canNext={Boolean(data.nextCursor)}
      pageCount={page + (data.nextCursor ? 2 : 1)}
      label={documents('onPage', { count: data.preparations.length })}
      positionLabel={documents('page', { page: page + 1 })}
      onPageChange={next => step(next, data.nextCursor, query.canUse)}
    /></PageFooter> : undefined}
  >
    {views}
    <div className="grid min-w-0 gap-4" {...(views ? invoicePanel('prepared') : {})}>
      {storageError}
      {!valid || query.isError ? <FinanceReadState
        error={query.error ?? true} errorMessage={() => t('preparation.unavailable')}
        retry={valid ? query.refetch : reset} retryLabel={t('reload')} minHeight
      /> : data ? <div data-nessie-private><FinanceDataTable model={table} onOpen={id => {
        if (query.canUse()) void open(preparationPath(kind, id))
      }} /></div> : <p role="status">{t('loading')}</p>}
    </div>
  </FinanceInventoryScreen>
}
