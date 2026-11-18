import { tableAccess, type TableAccessDecision } from '../access.js'
import type { TableCatalog, TableViewer, TeamDataDeps, TeamDataMode, TeamDbSession } from '../types.js'
import { lockTableRow, selectColumns, selectTables, type CatalogTable, type TableFilter } from './bookkeeping.js'
import { notAvailable } from './refusal.js'

// Finding one table inside a team database, and running a function in that
// database for a viewer. The query tranche and the tools consume
// `loadTableCatalog`; everything here answers `not_available` for a table
// that is missing, deleted or not the viewer's, alike.

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

export const nowOf = (deps: Pick<TeamDataDeps, 'now'>): Date => deps.now?.() ?? new Date()

/** Run `fn` in the viewer's team database: the selected team picks it, and nothing else can. */
export const inTeamDatabase = <T>(
  deps: TeamDataDeps, viewer: TableViewer, mode: TeamDataMode, fn: (session: TeamDbSession) => Promise<T>,
): Promise<T> => deps.teamData.withTeamDatabase(viewer.teamId, mode, fn)

/** How a caller named a table: a UUID is an id, anything else a live key. */
export const tableFilterOf = (tableKeyOrId: string): TableFilter => UUID.test(tableKeyOrId)
  ? { by: 'id', id: tableKeyOrId.toLowerCase() } : { by: 'key', key: tableKeyOrId }

/** A table by id or by key, live unless `deleted` is asked for; `not_available` when there is none. */
export const findTable = async (
  session: TeamDbSession, tableKeyOrId: string, options: { deleted?: boolean } = {},
): Promise<CatalogTable> => {
  const tables = await selectTables(session.client, tableFilterOf(tableKeyOrId))
  const table = tables[0]
  if (!table || (table.deletedAt !== null) !== (options.deleted ?? false)) throw notAvailable()
  return table
}

/**
 * A live table and its live columns, in order: keys for matching what a caller
 * wrote, physical names for SQL. It checks no access; callers that serve a
 * viewer use `loadReadableTable`.
 */
export const loadTableCatalog = async (session: TeamDbSession, tableKeyOrId: string): Promise<TableCatalog> => {
  const table = await findTable(session, tableKeyOrId)
  return { table, columns: await selectColumns(session.client, table.id) }
}

/** `loadTableCatalog` for a viewer: a table they may not read is not there. */
export const loadReadableTable = async (
  session: TeamDbSession, viewer: TableViewer, tableKeyOrId: string,
): Promise<TableCatalog & { access: TableAccessDecision }> => {
  const catalog = await loadTableCatalog(session, tableKeyOrId)
  const access = await tableAccess(viewer, catalog.table)
  if (!access.canRead) throw notAvailable()
  return { ...catalog, access }
}

/** A readable table, locked against concurrent column changes and row writes, read again under the lock. */
export const lockedTable = async (
  session: TeamDbSession, viewer: TableViewer, tableKeyOrId: string,
): Promise<TableCatalog & { access: TableAccessDecision }> => {
  const { table } = await loadReadableTable(session, viewer, tableKeyOrId)
  await lockTableRow(session.client, table.id)
  return loadReadableTable(session, viewer, table.id)
}

/** A table in the bin, for a viewer who may read it. */
export const loadDeletedReadableTable = async (
  session: TeamDbSession, viewer: TableViewer, tableId: string,
): Promise<CatalogTable> => {
  const table = await findTable(session, tableId, { deleted: true })
  if (!(await tableAccess(viewer, table)).canRead) throw notAvailable()
  return table
}

/** The tables a viewer may read, of those given, in the order given. */
export const readableTables = async <T extends { projectId: string | null }>(
  viewer: TableViewer, tables: readonly T[],
): Promise<T[]> => {
  const allowed = await Promise.all(tables.map(async (table) => (await tableAccess(viewer, table)).canRead))
  return tables.filter((_, index) => allowed[index])
}

/**
 * Every live table of the team the viewer may read, but `exceptTableId`, with
 * its live columns: what `inTable` and `notInTable` may look into, and what a
 * query draft is told about the team's other tables.
 */
export const loadReadableCatalogs = async (
  session: TeamDbSession, viewer: TableViewer, options: { exceptTableId?: string } = {},
): Promise<TableCatalog[]> => {
  const tables = (await readableTables(viewer, await selectTables(session.client, { by: 'live' })))
    .filter((table) => table.id !== options.exceptTableId)
  const catalogs: TableCatalog[] = []
  for (const table of tables) catalogs.push({ table, columns: await selectColumns(session.client, table.id) })
  return catalogs
}
