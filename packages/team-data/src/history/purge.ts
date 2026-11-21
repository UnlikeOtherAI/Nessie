import { TABLE_FIXED_LIMITS } from '@nessie/schemas'

import { lockTableSet, selectColumns, type CatalogTable } from '../catalog/bookkeeping.js'
import { dropPhysicalColumn, dropRowTable } from '../catalog/ddl.js'
import { quoteTdTable } from '../identifiers.js'
import type { TableCatalogColumn, TeamDbClient, TeamDbSession } from '../types.js'

// Removing for good what the bin holds: deleted tables, removed columns and
// deleted rows. A person empties the bin early; the daily job removes what is
// older than 30 days, and idempotency keys older than a day.
// docs/plans/2026-11-17-team-databases/storage.md → "Undo"

export type PurgeCounts = { tables: number; columns: number; rows: number; idempotency: number }

const DAY_MS = 86_400_000

/** A deleted table, its rows, columns, views and history. */
export const dropTableForGood = async (
  client: TeamDbClient, table: Pick<CatalogTable, 'id' | 'physical'>,
): Promise<void> => {
  await dropRowTable(client, table.physical)
  await client.query('DELETE FROM td.changes WHERE table_id = $1', [table.id])
  await client.query('DELETE FROM td.tables WHERE id = $1', [table.id])
}

/** A removed column and its values; its unique index goes with it. */
export const dropColumnForGood = async (
  client: TeamDbClient, tablePhysical: string, column: Pick<TableCatalogColumn, 'id' | 'physical'>,
): Promise<void> => {
  await dropPhysicalColumn(client, tablePhysical, column.physical)
  await client.query('DELETE FROM td.columns WHERE id = $1', [column.id])
}

/** Deleted rows of one table, those deleted before `before` when given. */
export const deleteRowsForGood = async (
  client: TeamDbClient, tablePhysical: string, before: Date | null,
): Promise<number> => (await client.query(
  `DELETE FROM ${quoteTdTable(tablePhysical)} WHERE _deleted_at IS NOT NULL AND ($1::timestamptz IS NULL
    OR _deleted_at < $1::timestamptz)`, [before])).rowCount ?? 0

type PurgeTable = { id: string; physical: string; deleted_at: Date | null }

/** Everything in this team database's bin older than 30 days, and idempotency keys older than a day. */
export const purgeExpired = async (session: TeamDbSession, now: Date): Promise<PurgeCounts> => {
  const { client } = session
  const cutoff = new Date(now.getTime() - TABLE_FIXED_LIMITS.binRetentionDays * DAY_MS)
  const counts: PurgeCounts = { tables: 0, columns: 0, rows: 0, idempotency: 0 }
  await lockTableSet(client)
  const tables = (await client.query<PurgeTable>('SELECT id, physical, deleted_at FROM td.tables ORDER BY id FOR UPDATE')).rows
  for (const table of tables) {
    if (table.deleted_at && table.deleted_at < cutoff) {
      await dropTableForGood(client, table)
      counts.tables += 1
      continue
    }
    for (const column of await selectColumns(client, table.id, 'removed')) {
      if (column.removedAt && new Date(column.removedAt) < cutoff) {
        await dropColumnForGood(client, table.physical, column)
        counts.columns += 1
      }
    }
    counts.rows += await deleteRowsForGood(client, table.physical, cutoff)
  }
  const keysBefore = new Date(now.getTime() - TABLE_FIXED_LIMITS.idempotencyRetentionHours * 3_600_000)
  counts.idempotency = (await client.query('DELETE FROM td.idempotency WHERE created_at < $1', [keysBefore]))
    .rowCount ?? 0
  return counts
}
