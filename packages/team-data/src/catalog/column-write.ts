import { randomUUID } from 'node:crypto'

import { isTableReservedKey, type TableColumnDefinition } from '@nessie/schemas'

import { TeamDataRefusalError } from '../errors.js'
import { quoteIdent, quoteTdTable } from '../identifiers.js'
import { castParam } from '../rows/cells.js'
import { checkCell } from '../rows/values.js'
import type { TableCatalogColumn, TeamDbClient } from '../types.js'
import { selectColumns } from './bookkeeping.js'
import { optionsFor } from './column-type.js'
import { addPhysicalColumn, syncColumnConstraints } from './ddl.js'
import { keyFromName, newColumnPhysical, uniqueKey } from './names.js'
import { refuse } from './refusal.js'

// Adding one column: its bookkeeping row and its physical column in the same
// transaction, existing rows filled with the default when one is given.

export type ColumnInsertContext = {
  table: { id: string; physical: string }
  /** Live column keys of the table; the new key is added to it. */
  taken: Set<string>
  position: number
  /** Live rows the table holds: a required column added to them needs a default. */
  liveRows: number
  actor: string
  at: Date
  /** JSON pointer of the definition in the request. */
  path: string
}

/** A column key the caller chose must be free; a made one is made free. */
export const resolveColumnKey = (wanted: string | undefined, name: string, taken: ReadonlySet<string>,
  path: string): string => {
  if (wanted === undefined) return uniqueKey(keyFromName(name, 'column'), taken, 'column')
  if (isTableReservedKey(wanted)) {
    throw refuse('reserved_key', path, 'id, created_at, updated_at, created_by and updated_by are every row\'s own.')
  }
  if (taken.has(wanted)) throw refuse('key_taken', path, `Another column of this table is called "${wanted}".`)
  return wanted
}

export const insertColumn = async (
  client: TeamDbClient, definition: TableColumnDefinition, context: ColumnInsertContext,
): Promise<TableCatalogColumn> => {
  const key = resolveColumnKey(definition.key, definition.name, context.taken, `${context.path}/key`)
  const options = optionsFor(definition.kind, definition.options, `${context.path}/options`)
  const required = definition.required ?? false
  const unique = definition.unique ?? false
  let fill: string | number | boolean | null = null
  if (definition.default !== undefined && definition.default !== null) {
    const check = checkCell({ key, name: definition.name, kind: definition.kind, options, required: false },
      definition.default, `${context.path}/default`)
    if (!check.ok) throw new TeamDataRefusalError(check.refusal)
    fill = check.value
  }
  if (required && context.liveRows > 0 && fill === null) {
    throw refuse('required_needs_default', `${context.path}/default`,
      'This table has rows already, so a column every row must fill needs a default value for them.')
  }
  if (unique && fill !== null && context.liveRows > 1) {
    throw refuse('repeated_values', `${context.path}/default`,
      'A column whose values must differ cannot give every existing row the same default.',
      { count: context.liveRows })
  }
  const id = randomUUID()
  const physical = newColumnPhysical()
  await client.query(
    `INSERT INTO td.columns (id, table_id, key, name, description, kind, options, required, is_unique, position,
      physical, created_at, created_by)
      VALUES ($1, $2, $3, $4, $5, $6, $7::jsonb, $8, $9, $10, $11, $12, $13)`,
    [id, context.table.id, key, definition.name, definition.description ?? '', definition.kind,
      JSON.stringify(options), required, unique, context.position, physical, context.at, context.actor])
  await addPhysicalColumn(client, context.table.physical, { physical, kind: definition.kind })
  if (fill !== null) {
    await client.query(`UPDATE ${quoteTdTable(context.table.physical)} SET ${quoteIdent(physical)} = ${
      castParam(1, definition.kind)}`, [fill])
  }
  await syncColumnConstraints(client, context.table.physical, { physical, kind: definition.kind, required, unique },
    { rebuildUnique: unique })
  context.taken.add(key)
  const column = (await selectColumns(client, context.table.id)).find((candidate) => candidate.id === id)
  if (!column) throw new Error('[team-data] a column just added is not in the bookkeeping')
  return column
}
