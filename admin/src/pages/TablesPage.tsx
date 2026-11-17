import { useParams, useSearchParams } from 'react-router-dom'
import { useTranslation } from 'react-i18next'
import { TableRowSlot } from '../components/features/tables/grid/TableRowSlot'
import { TableImportSlot } from '../components/features/tables/import/TableImportSlot'
import { TablesBinScreen } from '../components/features/tables/list/TablesBinScreen'
import { TablesHome, TablesMark } from '../components/features/tables/list/TablesHome'
import { TableScreen } from '../components/features/tables/page/TableScreen'
import { isTableNotAvailable, tableRefusalMessage, useTable } from '../components/features/tables/api'
import { Skeleton } from '../components/primitives/Skeleton'
import { ScreenHeader } from '../components/shared/ScreenHeader'
import { NotFoundPage } from './NotFoundPage'

// The Tables section's routes (navigation/tables-surfaces.ts).
// docs/plans/2026-11-17-team-databases/interface.md

/** `/tables`: the team's tables. */
export const TablesPage = () => <TablesHome />

/** `/tables/deleted`: Recently deleted. */
export const TablesDeletedPage = () => <TablesBinScreen />

/** `/tables/import`: the import flow, into a new table or, with `?into=`, into one that exists. */
export const TablesImportPage = () => {
  const { t } = useTranslation('tables')
  const [params] = useSearchParams()
  return (
    <div className="flex h-full min-h-0 flex-col">
      <ScreenHeader leading={<TablesMark />} title={t('import.title')} />
      <div className="flex min-h-0 flex-1 flex-col px-[var(--page-gutter)] py-5">
        <TableImportSlot intoTableId={params.get('into')} />
      </div>
    </div>
  )
}

/**
 * `/tables/:tableId`: one table. A table that is gone or not the reader's
 * answers the shared not-found page, and a project's table says nothing about
 * existing.
 */
export const TablePage = () => {
  const { tableId = '' } = useParams<{ tableId: string }>()
  const table = useTable(tableId)
  if (table.data) return <TableScreen detail={table.data} key={table.data.table.id} />
  if (table.isError && isTableNotAvailable(table.error)) return <NotFoundPage />
  return (
    <div className="flex h-full min-h-0 flex-col">
      <ScreenHeader leading={<TablesMark />} title="" />
      <div className="px-[var(--page-gutter)] py-5">
        {table.isError ? (
          <p className="text-sm text-[color:var(--tx2)]" role="alert">{tableRefusalMessage(table.error)}</p>
        ) : <Skeleton variant="list" />}
      </div>
    </div>
  )
}

/** `/tables/:tableId/rows/:rowId`: one row, as a phone edits it; a table that is not the reader's is not found. */
export const TableRowPage = () => {
  const { rowId = '', tableId = '' } = useParams<{ rowId: string; tableId: string }>()
  const table = useTable(tableId)
  if (table.isError && isTableNotAvailable(table.error)) return <NotFoundPage />
  return <TableRowSlot rowId={rowId} tableId={tableId} />
}
