import {
  TABLE_COLUMN_OPTIONS_SCHEMAS,
  TABLE_FIXED_LIMITS,
  TableEnumOptionsSchema,
  type TableChoice,
  type TableColumnKind,
  type TableColumnOptions,
  type TableTypeChangePreview,
} from '@nessie/schemas'

import { quoteIdent, quoteTdTable } from '../identifiers.js'
import { pgTypeOf } from '../rows/cells.js'
import type { TableCatalogColumn, TeamDbClient } from '../types.js'
import { convertedValue, mappingFromChoices, textOf, type ChoiceMapping } from './convert.js'
import { dropColumnChecks } from './ddl.js'
import { choiceCodeFromLabel } from './names.js'
import { pointer, refuse } from './refusal.js'

// Changing a column's type in place. The preview answers how many live values
// would be emptied, with up to 20 of them and the ids of up to 100 rows; the
// change itself empties them only when the caller said `emptyUnconvertible`.
// docs/plans/2026-11-17-team-databases/data-and-queries.md → "Column changes"

export type TypeTarget = { kind: TableColumnKind; options: TableColumnOptions }

type Planned = {
  target: TypeTarget
  /** For a Choice target: how text values map to codes. */
  mapping: ChoiceMapping | null
  /** A SQL boolean over the column: true where a live value would not convert. Uses $1, $2 for a mapping. */
  unconvertible: string
  values: unknown[]
}

const LIVE = '_deleted_at IS NULL'
const CHOICE_LABEL_MAX = 200

/** The options a kind takes, checked; a text column always names its format. */
export const optionsFor = (kind: TableColumnKind, options: unknown, path: string): TableColumnOptions => {
  const parsed = TABLE_COLUMN_OPTIONS_SCHEMAS[kind].safeParse(options ?? {})
  if (!parsed.success) {
    throw refuse('invalid_options', path, kind === 'enum'
      ? 'A Choice column needs its choices, each with its own code and a label.'
      : `These options do not suit a ${kind} column.`)
  }
  return parsed.data
}

/** A Choice column's choices, checked. */
const choicesFor = (options: unknown): TableChoice[] => {
  const parsed = TableEnumOptionsSchema.safeParse(options)
  if (!parsed.success) {
    throw refuse('invalid_options', pointer('options'), 'A Choice column needs its choices, each with its own code and a label.')
  }
  return parsed.data.choices
}

/** Each distinct live value becomes a choice, in the order it first appears; refused past 200. */
const derivedChoices = async (client: TeamDbClient, table: string, ref: string, from: TableColumnKind,
  path: string): Promise<{ choices: TableChoice[]; mapping: ChoiceMapping }> => {
  const text = textOf(from, ref)
  const values = (await client.query<{ value: string }>(
    `SELECT ${text} AS value FROM ${table} WHERE ${LIVE} AND ${ref} IS NOT NULL AND length(${text}) <= $1
      GROUP BY 1 ORDER BY min(_seq) LIMIT ${TABLE_FIXED_LIMITS.maxChoices + 1}`, [CHOICE_LABEL_MAX]))
    .rows.map((row) => row.value).filter((value) => value.trim() !== '')
  if (values.length > TABLE_FIXED_LIMITS.maxChoices) {
    throw refuse('invalid_options', path,
      `This column has more than ${TABLE_FIXED_LIMITS.maxChoices} different values, too many for a Choice column.`)
  }
  const taken = new Set<string>()
  const choices = values.map((value) => {
    const code = choiceCodeFromLabel(value, taken)
    taken.add(code)
    return { code, label: value.trim() }
  })
  return { choices, mapping: { values, codes: choices.map((choice) => choice.code) } }
}

const plan = async (
  client: TeamDbClient, tablePhysical: string, column: TableCatalogColumn,
  to: { kind: TableColumnKind; options?: unknown }, path: string,
): Promise<Planned> => {
  const table = quoteTdTable(tablePhysical)
  const ref = quoteIdent(column.physical)
  if (to.kind !== 'enum') {
    return {
      target: { kind: to.kind, options: optionsFor(to.kind, to.options, pointer('options')) },
      mapping: null,
      unconvertible: `(${convertedValue(column.kind, to.kind, ref)}) IS NULL`,
      values: [],
    }
  }
  const given = to.options === undefined ? null : choicesFor(to.options)
  const chosen = given
    ? { choices: given, mapping: mappingFromChoices(given) }
    : await derivedChoices(client, table, ref, column.kind, path)
  if (chosen.choices.length === 0) throw refuse('invalid_options', path, 'A Choice column needs at least one choice.')
  return {
    target: { kind: 'enum', options: { choices: chosen.choices } },
    mapping: chosen.mapping,
    unconvertible: `NOT (${textOf(column.kind, ref)} = ANY($1::text[]))`,
    values: [chosen.mapping.values],
  }
}

/** How many live values would be emptied, with examples and row ids. Reads only. */
const previewPlanned = async (
  client: TeamDbClient, tablePhysical: string, column: TableCatalogColumn, planned: Planned,
): Promise<TableTypeChangePreview> => {
  const table = quoteTdTable(tablePhysical)
  const ref = quoteIdent(column.physical)
  const bad = `${ref} IS NOT NULL AND ${planned.unconvertible}`
  const counts = (await client.query<{ checked: string; bad: string }>(
    `SELECT count(*) FILTER (WHERE ${ref} IS NOT NULL)::text AS checked, count(*) FILTER (WHERE ${bad})::text AS bad
      FROM ${table} WHERE ${LIVE}`, planned.values)).rows[0]
  const unconvertible = Number(counts?.bad ?? 0)
  const examples = unconvertible === 0 ? [] : (await client.query<{ value: string }>(
    `SELECT ${textOf(column.kind, ref)} AS value FROM ${table} WHERE ${LIVE} AND ${bad}
      GROUP BY 1 ORDER BY min(_seq) LIMIT ${TABLE_FIXED_LIMITS.maxExamples}`, planned.values)).rows.map((r) => r.value)
  const rowIds = unconvertible === 0 ? [] : (await client.query<{ id: string }>(
    `SELECT id FROM ${table} WHERE ${LIVE} AND ${bad} ORDER BY _seq LIMIT ${TABLE_FIXED_LIMITS.maxExampleRowIds}`,
    planned.values)).rows.map((row) => row.id)
  return { columnId: column.id, toKind: planned.target.kind, rowsChecked: Number(counts?.checked ?? 0),
    unconvertible, examples, rowIds }
}

/** What a type change would do, without doing it. */
export const previewTypeChange = async (
  client: TeamDbClient, tablePhysical: string, column: TableCatalogColumn,
  to: { kind: TableColumnKind; options?: unknown },
): Promise<TableTypeChangePreview> =>
  previewPlanned(client, tablePhysical, column, await plan(client, tablePhysical, column, to, pointer('kind')))

/**
 * Change the type. Refused with the preview's numbers when values would be
 * emptied and `emptyUnconvertible` is not set. The caller re-syncs the
 * column's constraints afterwards; the checks are dropped here first.
 */
export const applyTypeChange = async (
  client: TeamDbClient, tablePhysical: string, column: TableCatalogColumn,
  to: { kind: TableColumnKind; options?: unknown; emptyUnconvertible?: boolean },
): Promise<TypeTarget> => {
  const planned = await plan(client, tablePhysical, column, to, pointer('kind'))
  const preview = await previewPlanned(client, tablePhysical, column, planned)
  if (preview.unconvertible > 0 && !to.emptyUnconvertible) {
    throw refuse('unconvertible_values', pointer('kind'),
      `${preview.unconvertible} values in "${column.name}" are not ${to.kind} values. `
        + 'Change them first, or repeat the change with emptyUnconvertible to empty them.',
      { count: preview.unconvertible, examples: preview.examples, rowIds: preview.rowIds })
  }
  const table = quoteTdTable(tablePhysical)
  const ref = quoteIdent(column.physical)
  await client.query('SET LOCAL TIME ZONE \'UTC\'')
  await dropColumnChecks(client, tablePhysical, column.physical)
  // The unique index is rebuilt by the caller once the values are final, so a
  // conversion that makes two values equal is refused by the repeat check.
  await client.query(`DROP INDEX IF EXISTS ${quoteTdTable(`${column.physical}_uq`)}`)
  const toKind = planned.target.kind
  if (toKind !== 'enum') {
    await client.query(`ALTER TABLE ${table} ALTER COLUMN ${ref} TYPE ${pgTypeOf(toKind)}
      USING ${convertedValue(column.kind, toKind, ref)}`)
    return planned.target
  }
  if (pgTypeOf(column.kind) !== 'text') {
    await client.query(`ALTER TABLE ${table} ALTER COLUMN ${ref} TYPE text USING ${textOf(column.kind, ref)}`)
  }
  const { mapping } = planned
  if (!mapping) throw new Error('[team-data] a conversion to Choice is planned with its mapping')
  await client.query(`UPDATE ${table} AS r SET ${ref} = m.code FROM unnest($1::text[], $2::text[]) AS m(value, code)
    WHERE r.${ref} = m.value`, [mapping.values, mapping.codes])
  await client.query(`UPDATE ${table} SET ${ref} = NULL WHERE ${ref} IS NOT NULL AND NOT (${ref} = ANY($1::text[]))`,
    [mapping.codes])
  return planned.target
}
