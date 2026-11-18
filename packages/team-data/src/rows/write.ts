import {
  TABLE_FIXED_LIMITS, TableWriteRowsResultSchema, type TableChangeDetail, type TableChangeKind,
  type TableWriteRowsRequest, type TableWriteRowsResult,
} from '@nessie/schemas'

import { touchTable } from '../catalog/bookkeeping.js'
import { inTeamDatabase, loadReadableCatalogs, lockedTable, nowOf } from '../catalog/load.js'
import { assertTeamDatabaseHasRoom } from '../connections/index.js'
import { appendTableChange } from '../history/log.js'
import {
  tableActorRef, type TableViewer, type TeamDataDeps, type TeamDbClient, type TeamDbSession,
} from '../types.js'
import { deleteRows, insertRows, restoreRows, updateRows, upsertRows, type ModeResult } from './by-id.js'
import { deleteWhere, updateWhere, type FilterScope } from './by-filter.js'
import type { WriteContext } from './statements.js'

// `writeRows`: one function for every row write, from a person's grid, an
// agent's tool and an MCP client alike. At most 500 rows a call, one
// transaction, one outcome per row; the table's `row_count` and history
// change in the same transaction.
// docs/plans/2026-11-17-team-databases/data-and-queries.md → "Row writes"

export type WriteRowsOptions = {
  /**
   * The IANA zone a filter's relative time (`inLast`, `inCurrent`,
   * `inPrevious`) reads in: the team's when it has one, `UTC` otherwise.
   */
  timeZone?: string
}

/** Modes that can make the database bigger, refused when it is over its size. Deletes and restores always work. */
const GROWS = new Set<TableWriteRowsRequest['mode']>(['insert', 'update', 'upsert', 'updateWhere'])

const idempotencyKeyOf = (request: TableWriteRowsRequest): string | null =>
  'idempotencyKey' in request && request.idempotencyKey !== undefined ? request.idempotencyKey : null

/** The first result for this actor's key within a day, holding the key's lock to the end of the transaction. */
const replayed = async (
  client: TeamDbClient, actor: string, key: string, at: Date,
): Promise<TableWriteRowsResult | null> => {
  await client.query('SELECT pg_advisory_xact_lock(hashtext($1))', [`td.idempotency:${actor}:${key}`])
  const since = new Date(at.getTime() - TABLE_FIXED_LIMITS.idempotencyRetentionHours * 3_600_000)
  const row = (await client.query<{ result: unknown }>(
    'SELECT result FROM td.idempotency WHERE actor = $1 AND key = $2 AND created_at > $3', [actor, key, since])).rows[0]
  return row ? TableWriteRowsResultSchema.parse(row.result) : null
}

const remember = async (
  client: TeamDbClient, actor: string, key: string, at: Date, result: TableWriteRowsResult,
): Promise<void> => {
  await client.query(`INSERT INTO td.idempotency (key, actor, result, created_at) VALUES ($1, $2, $3::jsonb, $4)
    ON CONFLICT (actor, key) DO UPDATE SET result = EXCLUDED.result, created_at = EXCLUDED.created_at`,
  [key, actor, JSON.stringify(result), at])
}

/** A filter reads the team's other tables the viewer may read, as a query by the same viewer would. */
const filterScope = async (
  session: TeamDbSession, viewer: TableViewer, tableId: string, options: WriteRowsOptions,
): Promise<FilterScope> => ({
  timeZone: options.timeZone ?? 'UTC',
  otherTables: await loadReadableCatalogs(session, viewer, { exceptTableId: tableId }),
})

type Applied = { outcomes: ModeResult['outcomes']; liveDelta: number; kind: TableChangeKind; changed: number;
  detail: TableChangeDetail }

const fromMode = (result: ModeResult): Applied => {
  const ids = result.outcomes.filter((outcome) => outcome.status === 'accepted').map((outcome) => String(outcome.id))
  return {
    outcomes: result.outcomes, liveDelta: result.liveDelta, kind: result.kind, changed: ids.length,
    detail: { ...(ids.length > 0 ? { rowIds: ids } : {}), ...(result.cells.length > 0 ? { cells: result.cells } : {}) },
  }
}

const apply = async (
  context: WriteContext, request: TableWriteRowsRequest, maxRows: number, scope: () => Promise<FilterScope>,
): Promise<Applied> => {
  switch (request.mode) {
    case 'insert': return fromMode(await insertRows(context, request, { maxRows }))
    case 'update': return fromMode(await updateRows(context, request))
    case 'upsert': return fromMode(await upsertRows(context, request, { maxRows }))
    case 'delete': return fromMode(await deleteRows(context, request))
    case 'restore': return fromMode(await restoreRows(context, request, { maxRows }))
    case 'updateWhere':
    case 'deleteWhere': {
      const filter = request.mode === 'updateWhere'
        ? await updateWhere(context, request, await scope())
        : await deleteWhere(context, request, await scope())
      return {
        outcomes: [], liveDelta: filter.liveDelta, changed: filter.changed,
        kind: request.mode === 'updateWhere' ? 'rows.update' : 'rows.delete',
        detail: { where: request.where, ...(request.search ? { search: request.search } : {}),
          ...(filter.rowIds.length > 0 ? { rowIds: filter.rowIds } : {}),
          ...(filter.cells.length > 0 ? { cells: filter.cells } : {}) },
      }
    }
  }
}

/**
 * Write rows in any of the seven modes. A row that breaks a rule is refused
 * with the column and the rule; the others are written. A refusal of the
 * whole call (a limit, a wrong count, an `on` column that is not unique)
 * writes nothing. A repeat of an idempotency key by the same actor within a
 * day answers the first result and writes nothing.
 */
export const writeRows = async (
  deps: TeamDataDeps, viewer: TableViewer, request: TableWriteRowsRequest, options: WriteRowsOptions = {},
): Promise<TableWriteRowsResult> => inTeamDatabase(deps, viewer, 'write', async (session) => {
  const { client } = session
  const at = nowOf(deps)
  const actor = tableActorRef(viewer.actor)
  const catalog = await lockedTable(session, viewer, request.table)
  const key = idempotencyKeyOf(request)
  if (key !== null) {
    const earlier = await replayed(client, actor, key, at)
    if (earlier) return earlier
  }
  if (GROWS.has(request.mode)) await assertTeamDatabaseHasRoom(deps.teamData, session, deps.now)
  const applied = await apply({ client, catalog, actor, at }, request, deps.teamData.settings.limits.maxRows,
    () => filterScope(session, viewer, catalog.table.id, options))
  const rowCount = catalog.table.rowCount + applied.liveDelta
  let seq: number | null = null
  if (applied.changed > 0) {
    await client.query('UPDATE td.tables SET row_count = $2 WHERE id = $1', [catalog.table.id, rowCount])
    await touchTable(client, catalog.table.id, actor, at, { schema: false })
    seq = await appendTableChange(client, { tableId: catalog.table.id, kind: applied.kind, actor: viewer.actor, at,
      rowCount: applied.changed, detail: applied.detail })
  }
  const refused = applied.outcomes.filter((outcome) => outcome.status === 'refused').length
  const result = TableWriteRowsResultSchema.parse({
    outcomes: applied.outcomes, accepted: applied.changed, refused, rowCount, seq,
  })
  if (key !== null) await remember(client, actor, key, at, result)
  return result
})
