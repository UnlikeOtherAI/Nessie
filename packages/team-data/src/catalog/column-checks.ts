import { TABLE_FIXED_LIMITS, type TableColumnKind } from '@nessie/schemas'

import { quoteIdent, quoteTdTable } from '../identifiers.js'
import { isTextStored } from '../rows/cells.js'
import type { TeamDbClient } from '../types.js'
import { textOf } from './convert.js'
import { refuse } from './refusal.js'

// The checks a column change makes before it is allowed: empty cells before
// `required`, repeated values before `unique`, rows still using a choice
// before it is removed. Each refusal carries the count, up to 20 values and
// the ids of up to 100 rows. Only live rows count; a deleted row is checked
// again when it is restored.

type CheckedColumn = { physical: string; kind: TableColumnKind; name: string }

const LIVE = '_deleted_at IS NULL'

const idsWhere = async (client: TeamDbClient, table: string, where: string, values: unknown[]): Promise<string[]> =>
  (await client.query<{ id: string }>(
    `SELECT id FROM ${table} WHERE ${LIVE} AND ${where} ORDER BY _seq LIMIT ${TABLE_FIXED_LIMITS.maxExampleRowIds}`,
    values)).rows.map((row) => row.id)

const countWhere = async (client: TeamDbClient, table: string, where: string, values: unknown[]): Promise<number> =>
  Number((await client.query<{ n: string }>(
    `SELECT count(*)::text AS n FROM ${table} WHERE ${LIVE} AND ${where}`, values)).rows[0]?.n ?? 0)

/** Refuse turning on `required` while live cells are empty. */
export const assertNoEmptyCells = async (
  client: TeamDbClient, tablePhysical: string, column: CheckedColumn, path: string,
): Promise<void> => {
  const table = quoteTdTable(tablePhysical)
  const ref = quoteIdent(column.physical)
  const empty = isTextStored(column.kind) ? `(${ref} IS NULL OR ${ref} = '')` : `${ref} IS NULL`
  const count = await countWhere(client, table, empty, [])
  if (count === 0) return
  throw refuse('empty_required_cells', path,
    `${count} rows have no value in "${column.name}". Fill them or delete those rows first.`,
    { count, rowIds: await idsWhere(client, table, empty, []) })
}

/** Refuse turning on `unique` while live values repeat. */
export const assertNoRepeats = async (
  client: TeamDbClient, tablePhysical: string, column: CheckedColumn, path: string,
): Promise<void> => {
  const table = quoteTdTable(tablePhysical)
  const ref = quoteIdent(column.physical)
  const repeated = `${ref} IN (SELECT ${ref} FROM ${table} WHERE ${LIVE} AND ${ref} IS NOT NULL
    GROUP BY ${ref} HAVING count(*) > 1)`
  const count = await countWhere(client, table, repeated, [])
  if (count === 0) return
  const examples = (await client.query<{ value: string }>(
    `SELECT ${textOf(column.kind, ref)} AS value FROM ${table} WHERE ${LIVE} AND ${ref} IS NOT NULL
      GROUP BY ${ref} HAVING count(*) > 1 ORDER BY min(_seq) LIMIT ${TABLE_FIXED_LIMITS.maxExamples}`))
    .rows.map((row) => row.value)
  throw refuse('repeated_values', path,
    `${count} rows repeat a value in "${column.name}". Make each value different first.`,
    { count, examples, rowIds: await idsWhere(client, table, repeated, []) })
}

/** Refuse removing choices that live rows still hold. */
export const assertChoicesUnused = async (
  client: TeamDbClient, tablePhysical: string, column: CheckedColumn, codes: readonly string[], path: string,
): Promise<void> => {
  if (codes.length === 0) return
  const table = quoteTdTable(tablePhysical)
  const using = `${quoteIdent(column.physical)} = ANY($1::text[])`
  const count = await countWhere(client, table, using, [codes])
  if (count === 0) return
  throw refuse('choice_in_use', path,
    `${count} rows use a choice being removed from "${column.name}". Clear or change them first.`,
    { count, rowIds: await idsWhere(client, table, using, [codes]) })
}

/** Whether any row of the table, deleted ones included, exists: a required column added to it needs a default. */
export const tableHasRows = async (client: TeamDbClient, tablePhysical: string): Promise<boolean> =>
  (await client.query(`SELECT 1 FROM ${quoteTdTable(tablePhysical)} LIMIT 1`)).rowCount !== 0
