import { useMemo } from 'react'
import { useTranslation } from 'react-i18next'
import type { TableRecordsQuery } from '@nessie/schemas'
import { useOpenRoute } from '../../../../../navigation/useOpenRoute'
import { useToasts } from '../../../../../providers/ToastProvider'
import { Skeleton } from '../../../../primitives/Skeleton'
import { ScreenHeader } from '../../../../shared/ScreenHeader'
import { tableRefusalMessage, useTableQuery } from '../../api'
import type { TableRowSlotProps } from '../../page/slot-props'
import { TablesMark } from '../../TablesIcon'
import { TablesReadFailed } from '../../TablesReadFailed'
import { useTablesPaths } from '../../paths'
import { rowWriteProblem } from '../../refusals'
import { liveColumns } from '../column-types'
import { useDeletedRows } from '../useDeletedRows'
import { useOptimisticCells } from '../useOptimisticCells'
import { useRowWrites } from '../useRowWrites'
import { rowSummary } from './TableRowList'
import { RowField } from './RowField'

const rowQuery = (tableKey: string, rowId: string): TableRecordsQuery => ({
  version: '0', mode: 'records', from: tableKey, take: 1,
  where: { kind: 'predicate', field: 'id', op: 'eq', value: rowId },
})

/** One row, on a phone: every column as a labelled field, one under another. */
export const TableRowScreen = ({ detail, rowId }: TableRowSlotProps) => {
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
  const { write, announceDeleted } = useDeletedRows(detail)
  const cells = useOptimisticCells(read.data?.mode === 'records' ? read.data.rows : [], writes)
  const row = cells.rows[0]
  const title = row ? rowSummary(row, columns, locale, yesNo).title || t('phone.untitled') : ''

  const deleteRow = () => {
    if (!row || write.isPending) return
    write.mutate({ table: detail.table.key, mode: 'delete', ids: [row.id] }, {
      onSuccess: (result) => {
        const problem = rowWriteProblem(result, 1)
        if (problem) { pushToast({ title: problem, body: '' }); return }
        announceDeleted([row.id])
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
          items: [{ disabled: write.isPending, icon: 'trash', id: 'delete-row', label: t('phone.deleteRow'),
            onSelect: deleteRow }] }] : []}
        leading={<TablesMark />} onBack={() => void openRoute(paths.table(detail.table.id))}
        subtitle={detail.table.name} title={title} />
      <div className="min-h-0 flex-1 overflow-auto px-[var(--page-gutter)] py-4">
        {read.isPending ? <Skeleton variant="detail" /> : null}
        {read.isError ? <TablesReadFailed query={read} /> : null}
        {read.isSuccess && !row ? <p className="text-sm text-[color:var(--tx2)]">{t('phone.rowGone')}</p> : null}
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
