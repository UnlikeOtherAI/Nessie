import type { TableColumnKind } from '@nessie/schemas'

import { quoteIdent, quoteTdTable } from '../identifiers.js'
import { isTextStored, pgTypeOf } from '../rows/cells.js'
import type { TeamDbClient } from '../types.js'

// The DDL a table and its columns are made of. Every identifier is a physical
// name from the bookkeeping, quoted; the statements carry no values.
// docs/plans/2026-11-17-team-databases/storage.md → "Inside a team database"

export type PhysicalColumn = { physical: string; kind: TableColumnKind; required: boolean; unique: boolean }

/** The table a person sees: engine columns first, then one column per column, added later. */
export const createRowTable = async (client: TeamDbClient, physical: string): Promise<void> => {
  const table = quoteTdTable(physical)
  await client.query(`CREATE TABLE ${table} (
  id text PRIMARY KEY,
  _seq bigserial NOT NULL,
  _version integer NOT NULL DEFAULT 1,
  _created_at timestamptz NOT NULL, _created_by text NOT NULL,
  _updated_at timestamptz NOT NULL, _updated_by text NOT NULL,
  _deleted_at timestamptz, _deleted_by text
)`)
  await client.query(`CREATE INDEX ${quoteIdent(`${physical}_live`)} ON ${table} (_seq) WHERE _deleted_at IS NULL`)
}

export const dropRowTable = async (client: TeamDbClient, physical: string): Promise<void> => {
  await client.query(`DROP TABLE IF EXISTS ${quoteTdTable(physical)}`)
}

export const addPhysicalColumn = async (
  client: TeamDbClient, tablePhysical: string, column: Pick<PhysicalColumn, 'physical' | 'kind'>,
): Promise<void> => {
  await client.query(
    `ALTER TABLE ${quoteTdTable(tablePhysical)} ADD COLUMN ${quoteIdent(column.physical)} ${pgTypeOf(column.kind)}`)
}

export const dropPhysicalColumn = async (
  client: TeamDbClient, tablePhysical: string, physical: string,
): Promise<void> => {
  await client.query(`ALTER TABLE ${quoteTdTable(tablePhysical)} DROP COLUMN IF EXISTS ${quoteIdent(physical)}`)
}

const names = (physical: string) => ({ nfc: `${physical}_nfc`, required: `${physical}_req`, unique: `${physical}_uq` })

/** Drop the checks a type change would trip over: the NFC check and the required check. */
export const dropColumnChecks = async (
  client: TeamDbClient, tablePhysical: string, physical: string,
): Promise<void> => {
  const table = quoteTdTable(tablePhysical)
  const { nfc, required } = names(physical)
  await client.query(`ALTER TABLE ${table} DROP CONSTRAINT IF EXISTS ${quoteIdent(nfc)}`)
  await client.query(`ALTER TABLE ${table} DROP CONSTRAINT IF EXISTS ${quoteIdent(required)}`)
}

/**
 * Bring a column's constraints in line with its bookkeeping: text is NFC;
 * `required` holds every live row (a deleted row is exempt, and refused when
 * restored empty); `unique` is a partial unique index over live rows. A
 * removed column keeps its values and index but no required check, so new
 * rows can be written without it.
 */
export const syncColumnConstraints = async (
  client: TeamDbClient, tablePhysical: string, column: PhysicalColumn,
  options: { removed?: boolean; rebuildUnique?: boolean } = {},
): Promise<void> => {
  const table = quoteTdTable(tablePhysical)
  const ref = quoteIdent(column.physical)
  const { nfc, required, unique } = names(column.physical)
  await dropColumnChecks(client, tablePhysical, column.physical)
  if (column.kind === 'text') {
    await client.query(`ALTER TABLE ${table} ADD CONSTRAINT ${quoteIdent(nfc)} CHECK (${ref} IS NFC NORMALIZED)`)
  }
  if (column.required && !options.removed) {
    const filled = isTextStored(column.kind) ? `${ref} IS NOT NULL AND ${ref} <> ''` : `${ref} IS NOT NULL`
    await client.query(
      `ALTER TABLE ${table} ADD CONSTRAINT ${quoteIdent(required)} CHECK (_deleted_at IS NOT NULL OR (${filled}))`)
  }
  if (options.rebuildUnique) {
    await client.query(`DROP INDEX IF EXISTS ${quoteTdTable(unique)}`)
    if (column.unique) {
      await client.query(
        `CREATE UNIQUE INDEX ${quoteIdent(unique)} ON ${table} (${ref}) WHERE _deleted_at IS NULL`)
    }
  }
}

/** The column a unique-index or check violation names, from the constraint's physical name. */
export const columnOfConstraint = (constraint: string | undefined): string | null => {
  const match = /^(c_[0-9a-f]{12})_(uq|req|nfc)$/.exec(constraint ?? '')
  return match ? match[1]! : null
}
