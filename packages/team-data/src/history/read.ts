import {
  TableChangeDetailSchema, TableChangeKindSchema, type TableActorDisplay, type TableHistoryEntry,
} from '@nessie/schemas'

import { selectColumns, selectTables } from '../catalog/bookkeeping.js'
import { inTeamDatabase, tableFilterOf } from '../catalog/load.js'
import { notAvailable, pointer, refuse } from '../catalog/refusal.js'
import { tableAccess } from '../access.js'
import { quoteTdTable } from '../identifiers.js'
import type { TableViewer, TeamDataDeps } from '../types.js'

// Reading a table's history, newest first, by cursor. Names are not resolved
// here: the main database knows who `user:<id>` is, the team database does not.
// docs/plans/2026-11-17-team-databases/storage.md → "History"

/** A history entry as the team database holds it: `actor` is the stored reference. */
export type TableHistoryRecord = Omit<TableHistoryEntry, 'actor'> & { actor: string }

const PAGE = 50

/** `user:<id>`, `agent:<id>` or `system`, taken apart for display. */
export const parseTableActorRef = (actor: string): Pick<TableActorDisplay, 'actor' | 'kind' | 'id'> => {
  const [kind, ...rest] = actor.split(':')
  if ((kind === 'user' || kind === 'agent') && rest.length > 0) return { actor, kind, id: rest.join(':') }
  return { actor, kind: 'system', id: null }
}

type ChangeRecord = {
  seq: string; at: Date; actor: string; run_id: string | null; kind: string; row_count: number; detail: unknown
}

/**
 * A table's history, live or in the bin. `restorable` says whether the rows
 * a delete named, the column a removal took, or the table itself can still
 * be brought back from Recently deleted.
 */
export const readTableHistory = async (
  deps: TeamDataDeps, viewer: TableViewer, tableKeyOrId: string, options: { cursor?: string; limit?: number } = {},
): Promise<{ entries: TableHistoryRecord[]; cursor?: string }> => {
  if (options.cursor !== undefined && !/^[1-9]\d{0,18}$/.test(options.cursor)) {
    throw refuse('invalid_cursor', pointer('cursor'), 'This cursor is not one this history gave. Start again from the top.')
  }
  const limit = Math.max(1, Math.min(options.limit ?? PAGE, 200))
  return inTeamDatabase(deps, viewer, 'read', async ({ client }) => {
    const table = (await selectTables(client, tableFilterOf(tableKeyOrId))).at(0)
    if (!table || !(await tableAccess(viewer, table)).canRead) throw notAvailable()
    const records = (await client.query<ChangeRecord>(
      `SELECT seq::text AS seq, at, actor, run_id, kind, row_count, detail FROM td.changes
        WHERE table_id = $1 AND ($2::bigint IS NULL OR seq < $2::bigint) ORDER BY changes.seq DESC LIMIT $3`,
      [table.id, options.cursor ?? null, limit + 1])).rows
    const page = records.slice(0, limit)
    const removed = new Set((await selectColumns(client, table.id, 'removed')).map((column) => column.id))
    const entries: TableHistoryRecord[] = []
    for (const record of page) {
      const kind = TableChangeKindSchema.parse(record.kind)
      const detail = TableChangeDetailSchema.parse(record.detail)
      let restorable = false
      if (kind === 'table.delete') restorable = table.deletedAt !== null
      if (kind === 'column.remove') restorable = detail.columnId !== undefined && removed.has(detail.columnId)
      if (kind === 'rows.delete' && detail.rowIds && detail.rowIds.length > 0) {
        restorable = (await client.query(
          `SELECT 1 FROM ${quoteTdTable(table.physical)} WHERE id = ANY($1::text[]) AND _deleted_at IS NOT NULL LIMIT 1`,
          [detail.rowIds])).rowCount !== 0
      }
      entries.push({ seq: Number(record.seq), at: record.at.toISOString(), actor: record.actor, runId: record.run_id,
        tableId: table.id, kind, rowCount: record.row_count, detail, restorable })
    }
    const last = page.at(-1)
    return records.length > limit && last ? { entries, cursor: last.seq } : { entries }
  })
}
