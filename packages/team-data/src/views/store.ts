import { randomUUID } from 'node:crypto'

import {
  TableViewLayoutSchema,
  type TableQuery,
  type TableRefusal,
  type TableView,
  type TableViewLayout,
} from '@nessie/schemas'

import { TeamDataRefusalError } from '../errors.js'
import { TableQueryRefusedError } from '../query/refusals.js'
import { validateQuery } from '../query/validate.js'
import { tableActorRef, type TableActor, type TableCatalog, type TeamDbSession } from '../types.js'
import {
  servedViewLayout,
  servedViewQuery,
  storedViewLayout,
  storedViewQuery,
  type TableViewDroppedPart,
} from './translate.js'

// Saved views: a named query on one table and its layout, kept in the team
// database's `td.views`, seen by everyone who sees the table. "All rows" is
// not stored. docs/plans/2026-11-17-team-databases/data-and-queries.md → "Saved views"

/** A view as served, and the parts of it that named a column since removed. */
export type ServedTableView = { view: TableView; dropped: TableViewDroppedPart[] }

export type TableViewInput = {
  /** Replace this view; a new one is created when absent. */
  id?: string
  name: string
  query: unknown
  layout?: TableViewLayout
  position?: number
}

type ViewRow = {
  id: string
  table_id: string
  name: string
  query: TableQuery
  layout: Partial<TableViewLayout>
  position: number
  created_at: Date
  created_by: string
  updated_at: Date
  updated_by: string
}

const COLUMNS = 'id, table_id, name, query, layout, position, created_at, created_by, updated_at, updated_by'

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

const notAvailable = (): TeamDataRefusalError => new TeamDataRefusalError({
  code: 'not_available', path: '', message: 'That view does not exist or is not available to you.',
})

const serve = (row: ViewRow, catalog: TableCatalog, others: readonly TableCatalog[]): ServedTableView => {
  const { query, dropped } = servedViewQuery(row.query, catalog, others)
  return {
    view: {
      id: row.id,
      tableId: row.table_id,
      name: row.name,
      query,
      layout: servedViewLayout({
        hiddenColumns: row.layout.hiddenColumns ?? [], widths: row.layout.widths ?? {}, footer: row.layout.footer ?? {},
      }, catalog),
      position: Number(row.position),
      createdAt: row.created_at.toISOString(),
      createdBy: row.created_by,
      updatedAt: row.updated_at.toISOString(),
      updatedBy: row.updated_by,
    },
    dropped,
  }
}

/** The table's saved views in their order. */
export const listTableViews = async (
  session: TeamDbSession, catalog: TableCatalog, otherTables: readonly TableCatalog[],
): Promise<ServedTableView[]> => {
  const result = await session.client.query<ViewRow>({
    text: `SELECT ${COLUMNS} FROM td.views WHERE table_id = $1::uuid ORDER BY position, id`,
    values: [catalog.table.id],
  })
  return result.rows.map((row) => serve(row, catalog, otherTables))
}

const layoutRefusals = (layout: TableViewLayout, catalog: TableCatalog): TableRefusal[] => {
  const keys = new Set(catalog.columns.map((column) => column.key))
  const unknown = (key: string, path: string): TableRefusal => ({
    code: 'unknown_column', path, alternatives: catalog.columns.map((column) => column.key),
    message: `"${key}" is not a column of the table "${catalog.table.key}"; a layout names its column keys.`,
  })
  const check = (key: string, path: string): TableRefusal[] => (keys.has(key) ? [] : [unknown(key, path)])
  return [
    ...layout.hiddenColumns.flatMap((key, index) => check(key, `/layout/hiddenColumns/${index}`)),
    ...Object.keys(layout.widths).sort().flatMap((key) => check(key, `/layout/widths/${key}`)),
    ...Object.keys(layout.footer).sort().flatMap((key) => check(key, `/layout/footer/${key}`)),
  ]
}

/**
 * Create a view, or replace one of this table's. The query is validated
 * against the table first and stored with columns by id and without a
 * cursor. Runs in a session lent in `write` mode.
 */
export const saveTableView = async (
  session: TeamDbSession,
  catalog: TableCatalog,
  otherTables: readonly TableCatalog[],
  input: TableViewInput,
  actor: TableActor,
  now: Date,
): Promise<ServedTableView> => {
  const validation = validateQuery(input.query, catalog, otherTables)
  if (!validation.ok) throw new TableQueryRefusedError(validation.refusals.map((refusal) =>
    ({ ...refusal, path: `/query${refusal.path}` })))
  const layout = TableViewLayoutSchema.parse(input.layout ?? {})
  const layoutRefused = layoutRefusals(layout, catalog)
  if (layoutRefused.length) throw new TableQueryRefusedError(layoutRefused)
  const query = { ...validation.query, cursor: undefined }
  const stored = JSON.stringify(storedViewQuery(query, catalog, otherTables))
  const storedLayout = JSON.stringify(storedViewLayout(layout, catalog))
  const by = tableActorRef(actor)
  if (input.id !== undefined) {
    if (!UUID.test(input.id)) throw notAvailable()
    const result = await session.client.query<ViewRow>({
      text: `UPDATE td.views SET name = $3::text, query = $4::jsonb, layout = $5::jsonb,
        position = COALESCE($6::double precision, position), updated_at = $7::timestamptz, updated_by = $8::text
        WHERE id = $1::uuid AND table_id = $2::uuid RETURNING ${COLUMNS}`,
      values: [input.id, catalog.table.id, input.name, stored, storedLayout, input.position ?? null, now, by],
    })
    const row = result.rows[0]
    if (!row) throw notAvailable()
    return serve(row, catalog, otherTables)
  }
  const result = await session.client.query<ViewRow>({
    text: `INSERT INTO td.views (${COLUMNS})
      SELECT $1::uuid, $2::uuid, $3::text, $4::jsonb, $5::jsonb,
        COALESCE($6::double precision,
          (SELECT COALESCE(max(position), 0) + 1 FROM td.views WHERE table_id = $2::uuid)),
        $7::timestamptz, $8::text, $7::timestamptz, $8::text
      RETURNING ${COLUMNS}`,
    values: [randomUUID(), catalog.table.id, input.name, stored, storedLayout, input.position ?? null, now, by],
  })
  const row = result.rows[0]
  if (!row) throw new Error('[team-data] a view insert returned no row')
  return serve(row, catalog, otherTables)
}

/** Delete one of this table's views; another table's view, or none, is `not_available`. */
export const deleteTableView = async (
  session: TeamDbSession, catalog: TableCatalog, viewId: string,
): Promise<void> => {
  if (!UUID.test(viewId)) throw notAvailable()
  const result = await session.client.query({
    text: 'DELETE FROM td.views WHERE id = $1::uuid AND table_id = $2::uuid',
    values: [viewId, catalog.table.id],
  })
  if (!result.rowCount) throw notAvailable()
}
