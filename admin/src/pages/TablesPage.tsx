import type { ComponentType } from 'react'
import { useParams, useSearchParams } from 'react-router-dom'
import { useTranslation } from 'react-i18next'
import { lazyDoorway } from '../lib/lazy-doorway'
import { TablesMark } from '../components/features/tables/TablesIcon'
import { useTablesPaths } from '../components/features/tables/paths'
import { useOpenRoute } from '../navigation/useOpenRoute'
import { isTableNotAvailable, useTable } from '../components/features/tables/api'
import { TableOpenFailed } from '../components/features/tables/page/TableOpenFailed'
import { Skeleton } from '../components/primitives/Skeleton'
import { ScreenHeader } from '../components/shared/ScreenHeader'
import { useTablesEnabled } from '../components/features/tables/useTablesEnabled'
import { NotFoundPage } from './NotFoundPage'

const TableRowSlot = lazyDoorway(
  () => import('../components/features/tables/grid/TableRowSlot').then((module) => ({ default: module.TableRowSlot })),
)
const TableImportSlot = lazyDoorway(
  () => import('../components/features/tables/import/TableImportSlot').then((module) => ({ default: module.TableImportSlot })),
)
const TablesBinScreen = lazyDoorway(
  () => import('../components/features/tables/list/TablesBinScreen').then((module) => ({ default: module.TablesBinScreen })),
)
const TablesHome = lazyDoorway(
  () => import('../components/features/tables/list/TablesHome').then((module) => ({ default: module.TablesHome })),
)
const TableScreen = lazyDoorway(
  () => import('../components/features/tables/page/TableScreen').then((module) => ({ default: module.TableScreen })),
)

// Tables' routes, in Docs and in a project's Docs (navigation/tables-surfaces.ts).
// docs/plans/2026-11-17-team-databases/interface.md

/** With Tables switched off (`features.tables`), every route of the section is the shared not-found page. */
const whenTablesOn = (Page: ComponentType) => {
  const Gated = () => useTablesEnabled() ? <Page /> : <NotFoundPage />
  return Gated
}

/** `/knowledge-base/tables`: the team's tables; `/projects/:projectId/docs/tables`: a project's. */
export const TablesPage = whenTablesOn(() => <TablesHome />)

/** `/knowledge-base/tables/deleted`: Recently deleted. */
export const TablesDeletedPage = whenTablesOn(() => <TablesBinScreen />)

/** `…/tables/import`: the import flow, into a new table or, with `?into=`, into one that exists. */
export const TablesImportPage = whenTablesOn(() => <TablesImport />)

const TablesImport = () => {
  const { t } = useTranslation('tables')
  const [params] = useSearchParams()
  const openRoute = useOpenRoute()
  const paths = useTablesPaths()
  return (
    <div className="flex h-full min-h-0 flex-col">
      <ScreenHeader leading={<TablesMark />} onBack={() => void openRoute(paths.list)} title={t('import.title')} />
      <div className="flex min-h-0 flex-1 flex-col px-[var(--page-gutter)] py-5">
        <TableImportSlot intoTableId={params.get('into')} />
      </div>
    </div>
  )
}

/**
 * `…/tables/:tableId`: one table. A table that is gone or not the reader's
 * answers the shared not-found page, and a project's table says nothing about
 * existing.
 */
export const TablePage = whenTablesOn(() => <TableOne />)

const TableOne = () => {
  const { t } = useTranslation('tables')
  const { tableId = '' } = useParams<{ tableId: string }>()
  const table = useTable(tableId)
  const openRoute = useOpenRoute()
  const paths = useTablesPaths()
  if (table.data) return <TableScreen detail={table.data} key={table.data.table.id} />
  if (table.isError && isTableNotAvailable(table.error)) return <NotFoundPage />
  return (
    <div className="flex h-full min-h-0 flex-col">
      <ScreenHeader leading={<TablesMark />} onBack={() => void openRoute(paths.list)}
        title={table.isError ? t('title') : ''} />
      <div className="px-[var(--page-gutter)] py-5">
        {table.isError ? <TableOpenFailed onRetry={() => void table.refetch()} retrying={table.isFetching} />
          : <Skeleton variant="list" />}
      </div>
    </div>
  )
}

/** `…/tables/:tableId/rows/:rowId`: one row, as a phone edits it; a table that is not the reader's is not found. */
export const TableRowPage = whenTablesOn(() => <TableRowOne />)

const TableRowOne = () => {
  const { rowId = '', tableId = '' } = useParams<{ rowId: string; tableId: string }>()
  const table = useTable(tableId)
  if (table.isError && isTableNotAvailable(table.error)) return <NotFoundPage />
  return <TableRowSlot rowId={rowId} tableId={tableId} />
}
