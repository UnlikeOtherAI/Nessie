import type { EncryptionKeyRingInput } from '@nessie/runtime'
import type {
  TableAggregateQuery,
  TableAggregateResult,
  TableCellValue,
  TableQueryResult,
  TableRecordsQuery,
  TableRecordsResult,
  TableRow,
} from '@nessie/schemas'

import { quoteTdTable } from '../identifiers.js'
import type { TableCatalog, TeamDbSession } from '../types.js'
import { compileQuery, type CompiledQuery, type RecordsPosition } from './compile.js'
import { decodeQueryCursor, encodeQueryCursor } from './cursor.js'
import { TableQueryRefusedError } from './refusals.js'
import { decodeWire } from './sql.js'
import { validateQuery } from './validate.js'

// The runner: validate, compile, run inside the read-only transaction
// `withTeamDatabase(teamId, 'read', …)` lends, and decode each kind to its
// wire value. A query never writes; one that runs out of time is answered
// `query_too_slow` by the session itself.
// docs/plans/2026-11-17-team-databases/data-and-queries.md → "The query document"

export type RunQueryContext = {
  /** The instant a first page's relative time reads; a later page reads the one its cursor carries. */
  now: Date
  /** An IANA zone: the team's when it has one, `UTC` otherwise. */
  timeZone: string
  /** The other tables of the team the caller may read. */
  otherTables: readonly TableCatalog[]
  /** The deployment's at-rest key ring, which signs cursors. */
  encryptionKeyRing: EncryptionKeyRingInput
}

type Row = Record<string, unknown>

const decodeOutputs = (compiled: CompiledQuery, row: Row): Record<string, TableCellValue> =>
  Object.fromEntries(compiled.outputs.map((output) =>
    [output.column.key, decodeWire(output.kind, row[output.alias])]))

const count = (raw: unknown): number => {
  const value = Number(raw)
  if (!Number.isSafeInteger(value) || value < 0) throw new Error('[team-data] a count did not read as a count')
  return value
}

/** A cursor that names a row this table never had is refused rather than read as the first page. */
const assertRowExists = async (session: TeamDbSession, catalog: TableCatalog, id: string, invalid: Error) => {
  const found = await session.client.query({
    text: `SELECT 1 FROM ${quoteTdTable(catalog.table.physical)} WHERE "id" = $1::text`,
    values: [id],
  })
  if (!found.rowCount) throw invalid
}

const runRecords = async (
  session: TeamDbSession, query: TableRecordsQuery, catalog: TableCatalog, context: RunQueryContext,
): Promise<TableRecordsResult> => {
  const cursor = query.cursor
    ? decodeQueryCursor(context.encryptionKeyRing, query, catalog, query.cursor)
    : null
  if (cursor && cursor.values === null) {
    const refused = new TableQueryRefusedError([{ code: 'invalid_cursor', path: '/cursor',
      message: 'The row this cursor continues from no longer exists. '
        + 'Send the query without "cursor" to start again.' }])
    await assertRowExists(session, catalog, cursor.id, refused)
  }
  const anchor = cursor ? new Date(cursor.anchor) : context.now
  const after: RecordsPosition | undefined = cursor ? { id: cursor.id, values: cursor.values } : undefined
  const compiled = compileQuery(query, catalog,
    { anchor, timeZone: context.timeZone, otherTables: context.otherTables, after })
  const result = await session.client.query<Row>({ text: compiled.text, values: compiled.values })
  const first = result.rows[0]
  if (!first) throw new Error('[team-data] a records statement answered no row')
  const total = count(first._total)
  const matched = result.rows.filter((row) => row._id !== null && row._id !== undefined)
  const page = matched.slice(0, query.take)
  const rows: TableRow[] = page.map((row) => ({
    id: String(row._id),
    version: count(row._version),
    values: decodeOutputs(compiled, row),
  }))
  const last = page.at(-1)
  const next = matched.length > query.take && last
    ? encodeQueryCursor(context.encryptionKeyRing, query, catalog, {
      anchor: anchor.toISOString(),
      id: String(last._id),
      values: compiled.orderKinds.map((_, index) => {
        const value = last[`_k${index}`]
        return value === null || value === undefined ? null : String(value)
      }),
    })
    : undefined
  return {
    mode: 'records',
    rows,
    total,
    ...(next ? { cursor: next } : {}),
    anchor: anchor.toISOString(),
    columns: compiled.outputs.map((output) => output.column),
  }
}

const runAggregate = async (
  session: TeamDbSession, query: TableAggregateQuery, catalog: TableCatalog, context: RunQueryContext,
): Promise<TableAggregateResult> => {
  const compiled = compileQuery(query, catalog,
    { anchor: context.now, timeZone: context.timeZone, otherTables: context.otherTables })
  const result = await session.client.query<Row>({ text: compiled.text, values: compiled.values })
  const total = result.rows[0] ? count(result.rows[0]._groups) : 0
  return {
    mode: 'aggregate',
    groups: result.rows.map((row) => decodeOutputs(compiled, row)),
    total,
    truncated: total > result.rows.length,
    anchor: context.now.toISOString(),
    columns: compiled.outputs.map((output) => output.column),
  }
}

/**
 * Run a query document on one table inside a session `withTeamDatabase`
 * lent in `read` mode. A document that breaks a rule throws
 * `TableQueryRefusedError` with every refusal; a bad cursor throws
 * `invalid_cursor`.
 */
export const runQuery = async (
  session: TeamDbSession, input: unknown, catalog: TableCatalog, context: RunQueryContext,
): Promise<TableQueryResult> => {
  const validation = validateQuery(input, catalog, context.otherTables)
  if (!validation.ok) throw new TableQueryRefusedError(validation.refusals)
  const query = validation.query
  return query.mode === 'records'
    ? runRecords(session, query, catalog, context)
    : runAggregate(session, query, catalog, context)
}
