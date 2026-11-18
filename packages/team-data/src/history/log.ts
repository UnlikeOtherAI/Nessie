import { TableChangeDetailSchema, type TableChangeDetail, type TableChangeKind } from '@nessie/schemas'

import { tableActorRef, type TableActor, type TeamDbClient } from '../types.js'

// The change log: every write appends one `td.changes` row in the same
// transaction as the write, so the history never disagrees with the data.
// docs/plans/2026-11-17-team-databases/storage.md → "History"

export type TableChange = {
  tableId: string
  kind: TableChangeKind
  actor: TableActor
  at: Date
  /** Rows the change touched. */
  rowCount?: number
  detail?: TableChangeDetail
}

/** Append one entry and answer its `seq`, which is also what `table.changed` announces. */
export const appendTableChange = async (client: TeamDbClient, change: TableChange): Promise<number> => {
  const detail = TableChangeDetailSchema.parse(change.detail ?? {})
  const runId = change.actor.kind === 'agent' ? change.actor.runId : null
  const result = await client.query<{ seq: string }>(
    `INSERT INTO td.changes (at, actor, run_id, table_id, kind, row_count, detail)
      VALUES ($1, $2, $3, $4, $5, $6, $7::jsonb) RETURNING seq::text AS seq`,
    [change.at, tableActorRef(change.actor), runId, change.tableId, change.kind, change.rowCount ?? 0,
      JSON.stringify(detail)])
  return Number(result.rows[0]?.seq)
}

/** The before and after of each field an update changed, for `detail.fields`. */
export const changedFields = (
  before: Record<string, unknown>, after: Record<string, unknown>,
): Record<string, { before: unknown; after: unknown }> => Object.fromEntries(Object.keys(after)
  .filter((key) => after[key] !== undefined && JSON.stringify(before[key]) !== JSON.stringify(after[key]))
  .map((key) => [key, { before: before[key] ?? null, after: after[key] }]))
