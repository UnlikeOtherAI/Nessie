import type { TableColumn, TableSummary, TableView, TableViewLayout } from '@nessie/schemas'

import { tableAccess, type TableAccessDecision } from '../access.js'
import { selectColumns } from '../catalog/bookkeeping.js'
import {
  inTeamDatabase, loadDeletedReadableTable, loadReadableCatalogs, loadReadableTable, nowOf,
} from '../catalog/load.js'
import { publicColumn, publicTable } from '../catalog/tables.js'
import { TeamDataRefusalError } from '../errors.js'
import type { TableCatalog, TableViewer, TeamDataDeps, TeamDbSession } from '../types.js'
import { deleteTableView, listTableViews, saveTableView, type ServedTableView } from './store.js'

// Views for a viewer: each opens the viewer's team database, finds a table
// they may read, and calls the store. What `/api/v1/tables/:tableId/views`, the
// table's detail and the agent tools call, so none of them opens a session of
// its own. docs/plans/2026-11-17-team-databases/data-and-queries.md → "Saved views"

/** A view as the wire serves it: the parts that named a removed column ride along as `dropped`. */
const served = ({ view, dropped }: ServedTableView): TableView => ({ ...view, dropped })

/** A readable live table, and the other tables of the team the viewer may read. */
const scopeOf = async (
  session: TeamDbSession, viewer: TableViewer, tableKeyOrId: string,
): Promise<{ catalog: TableCatalog & { access: TableAccessDecision }; otherTables: TableCatalog[] }> => {
  const catalog = await loadReadableTable(session, viewer, tableKeyOrId)
  return { catalog, otherTables: await loadReadableCatalogs(session, viewer, { exceptTableId: catalog.table.id }) }
}

export type TableDetail = {
  table: TableSummary
  columns: TableColumn[]
  views: TableView[]
  access: TableAccessDecision
}

/**
 * One table with its live columns, its views and what the viewer may do. A
 * table in the bin is answered only when `deleted` is asked for, which is
 * what a delete hands back.
 */
export const getTableDetail = async (
  deps: TeamDataDeps, viewer: TableViewer, tableKeyOrId: string, options: { deleted?: boolean } = {},
): Promise<TableDetail> => inTeamDatabase(deps, viewer, 'read', async (session) => {
  if (options.deleted) {
    const table = await loadDeletedReadableTable(session, viewer, tableKeyOrId)
    const columns = await selectColumns(session.client, table.id)
    const otherTables = await loadReadableCatalogs(session, viewer, { exceptTableId: table.id })
    const views = await listTableViews(session, { table, columns }, otherTables)
    return { table: publicTable(table), columns: columns.map(publicColumn), views: views.map(served),
      access: await tableAccess(viewer, table) }
  }
  const { catalog, otherTables } = await scopeOf(session, viewer, tableKeyOrId)
  const views = await listTableViews(session, catalog, otherTables)
  return { table: publicTable(catalog.table), columns: catalog.columns.map(publicColumn), views: views.map(served),
    access: catalog.access }
})

/** The table's saved views, in their order. */
export const listViewsOfTable = async (
  deps: TeamDataDeps, viewer: TableViewer, tableKeyOrId: string,
): Promise<TableView[]> => inTeamDatabase(deps, viewer, 'read', async (session) => {
  const { catalog, otherTables } = await scopeOf(session, viewer, tableKeyOrId)
  return (await listTableViews(session, catalog, otherTables)).map(served)
})

/** Save a new view of a table the viewer may read. */
export const createViewOfTable = async (
  deps: TeamDataDeps, viewer: TableViewer, tableKeyOrId: string,
  input: { name: string; query: unknown; layout?: TableViewLayout },
): Promise<TableView> => inTeamDatabase(deps, viewer, 'write', async (session) => {
  const { catalog, otherTables } = await scopeOf(session, viewer, tableKeyOrId)
  return served(await saveTableView(session, catalog, otherTables, input, viewer.actor, nowOf(deps)))
})

/** Change a view: what the patch names, over the view as it is served now. */
export const updateViewOfTable = async (
  deps: TeamDataDeps, viewer: TableViewer, tableKeyOrId: string, viewId: string,
  patch: { name?: string; query?: unknown; layout?: TableViewLayout; position?: number },
): Promise<TableView> => inTeamDatabase(deps, viewer, 'write', async (session) => {
  const { catalog, otherTables } = await scopeOf(session, viewer, tableKeyOrId)
  const current = (await listTableViews(session, catalog, otherTables)).find((entry) => entry.view.id === viewId)
  if (!current) {
    throw new TeamDataRefusalError({ code: 'not_available', path: '',
      message: 'That view does not exist or is not available to you.' })
  }
  return served(await saveTableView(session, catalog, otherTables, {
    id: viewId,
    name: patch.name ?? current.view.name,
    query: patch.query ?? current.view.query,
    layout: patch.layout ?? current.view.layout,
    ...(patch.position !== undefined ? { position: patch.position } : {}),
  }, viewer.actor, nowOf(deps)))
})

/** Delete one of the table's views. */
export const deleteViewOfTable = async (
  deps: TeamDataDeps, viewer: TableViewer, tableKeyOrId: string, viewId: string,
): Promise<void> => inTeamDatabase(deps, viewer, 'write', async (session) => {
  const { catalog } = await scopeOf(session, viewer, tableKeyOrId)
  await deleteTableView(session, catalog, viewId)
})
