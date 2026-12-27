import { useMemo } from 'react'
import { useTranslation } from 'react-i18next'
import type { TableDetailResponse, TableRecordsQuery } from '@nessie/schemas'
import { useOpenRoute } from '../../../../../navigation/useOpenRoute'
import { useToasts } from '../../../../../providers/ToastProvider'
import { Skeleton } from '../../../../primitives/Skeleton'
import { ScreenHeader } from '../../../../shared/ScreenHeader'
import {
  tableRefusalMessage, useTable, useTableQuery, useWriteTableRows,
} from '../../api'
import { TablesMark } from '../../TablesIcon'
import { useTablesPaths } from '../../paths'
import { formatCount } from '../../present'
import { liveColumns } from '../column-types'
import { useOptimisticCells } from '../useOptimisticCells'
import { useRowWrites } from '../useRowWrites'
import { rowSummary } from './TableRowList'
import { RowField } from './RowField'

const rowQuery = (tableKey: string, rowId: string): TableRecordsQuery => ({
  version: '0', mode: 'records', from: tableKey, take: 1,
  where: { kind: 'predicate', field: 'id', op: 'eq', value: rowId },
})

/** One row, on a phone: every column as a labelled field, one under another. */
const RowBody = ({ detail, rowId }: { detail: TableDetailResponse; rowId: string }) => {
  const { i18n, t } = useTranslation('tablesGrid')
  const openRoute = useOpenRoute()
  const paths = useTablesPaths()
  const { pushToast } = useToasts()
  const locale = i18n.resolvedLanguage ?? i18n.language
  const yesNo = { yes: t('grid.yes'), no: t('grid.no') }
  const columns = useMemo(() => liveColumns(detail.columns), [detail.columns])
  const query = useMemo(() => rowQuery(detail.table.key, rowId), [detail.table.key, rowId])
  const read = useTableQuery(detail.table.id, query)
  const writes = useRowWrites(detail)
  const remove = useWriteTableRows(detail.table.id)
  const cells = useOptimisticCells(read.data?.mode === 'records' ? read.data.rows : [], writes)
  const row = cells.rows[0]
  const title = row ? rowSummary(row, columns, locale, yesNo).title || t('phone.untitled') : ''

  const deleteRow = () => {
    if (!row) return
    remove.mutate({ table: detail.table.key, mode: 'delete', ids: [row.id] }, {
      onSuccess: () => {
        pushToast({ title: t('bulk.deleted', { count: 1, formatted: formatCount(1) }), body: '',
          actionLabel: t('bulk.undo'), onOpen: () => remove.mutate({ table: detail.table.key, mode: 'restore',
            ids: [row.id] }, { onError: (error) => pushToast({ title: tableRefusalMessage(error), body: '' }) }) })
        void openRoute(paths.table(detail.table.id))
      },
      onError: (error) => pushToast({ title: tableRefusalMessage(error), body: '' }),
    })
  }

  return (
    <div className="flex h-full min-h-0 flex-col" data-testid="table-row-screen">
      <ScreenHeader
        actions={detail.access.canEdit && row ? [{ icon: 'ellipsis', id: 'more', kind: 'menu', label: t('phone.more'),
          priority: 60,
          items: [{ icon: 'trash', id: 'delete-row', label: t('phone.deleteRow'), onSelect: deleteRow }] }] : []}
        leading={<TablesMark />} onBack={() => void openRoute(paths.table(detail.table.id))}
        subtitle={detail.table.name} title={title} />
      <div className="min-h-0 flex-1 overflow-auto px-[var(--page-gutter)] py-4">
        {read.isPending ? <Skeleton variant="detail" /> : null}
        {read.isError ? (
          <p className="text-sm text-[color:var(--tx2)]" role="alert">{tableRefusalMessage(read.error)}</p>
        ) : null}
        {read.data && !row ? <p className="text-sm text-[color:var(--tx2)]">{t('phone.rowGone')}</p> : null}
        {row ? (
          <div className="grid gap-5">
            {columns.map((column) => (
              <RowField canEdit={detail.access.canEdit} column={column} key={column.id} locale={locale} row={row}
                save={cells.save} yesNo={yesNo} />
            ))}
          </div>
        ) : null}
      </div>
    </div>
  )
}

/**
 * `…/tables/:tableId/rows/:rowId`: the phone's page for one row. A table that
 * is gone or not the reader's is the route's not-found page, decided there.
 */
export const TableRowScreen = ({ rowId, tableId }: { rowId: string; tableId: string }) => {
  const table = useTable(tableId)
  if (table.data) return <RowBody detail={table.data} key={`${tableId}:${rowId}`} rowId={rowId} />
  return (
    <div className="flex h-full min-h-0 flex-col">
      <ScreenHeader leading={<TablesMark />} title="" />
      <div className="px-[var(--page-gutter)] py-5">
        {table.isError ? (
          <p className="text-sm text-[color:var(--tx2)]" role="alert">{tableRefusalMessage(table.error)}</p>
        ) : <Skeleton variant="detail" />}
      </div>
    </div>
  )
}
