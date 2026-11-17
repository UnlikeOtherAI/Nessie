import type { TableChoice, TableColumnKind } from '@nessie/schemas'

// Converting a column from one kind to another, as SQL expressions over its
// physical column. Every value goes through its text form, so "anything to
// text" and "text to a type" compose: a value converts when its text parses
// as the new kind, and is empty otherwise. The patterns are constants; no
// value a person wrote is ever part of the text.
// docs/plans/2026-11-17-team-databases/data-and-queries.md → "Column changes"

/** A value's text form: what it becomes in a text column, and what a conversion parses. */
export const textOf = (kind: TableColumnKind, ref: string): string => {
  switch (kind) {
    case 'text':
    case 'enum':
      return ref
    case 'integer':
    case 'decimal':
      return `${ref}::text`
    case 'boolean':
      return `CASE WHEN ${ref} THEN 'true' WHEN NOT ${ref} THEN 'false' END`
    case 'date':
      return `to_char(${ref}, 'YYYY-MM-DD')`
    case 'instant':
      return `to_char(${ref} AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS"Z"')`
  }
}

const INTEGER = '^[+-]?[0-9]{1,18}$'
const DECIMAL = '^[+-]?([0-9]+([.][0-9]*)?|[.][0-9]+)([eE][+-]?[0-9]{1,3})?$'
const DATE = '^[0-9]{4}-[0-9]{2}-[0-9]{2}$'
const INSTANT = '^[0-9]{4}-[0-9]{2}-[0-9]{2}([T ][0-9]{2}:[0-9]{2}(:[0-9]{2}([.][0-9]+)?)?)?(Z|[+-][0-9]{2}(:?[0-9]{2})?)?$'

/** A text expression parsed as `kind`, or NULL when it does not parse. Not for `enum`, which maps by value. */
const parsedAs = (kind: Exclude<TableColumnKind, 'enum'>, text: string): string => {
  const t = `btrim(${text})`
  switch (kind) {
    case 'text':
      return text
    case 'integer':
      return `CASE WHEN ${t} ~ '${INTEGER}' THEN ${t}::bigint END`
    case 'decimal':
      return `CASE WHEN ${t} ~ '${DECIMAL}' THEN ${t}::numeric END`
    case 'boolean':
      return `CASE lower(${t}) WHEN 'true' THEN true WHEN 'yes' THEN true WHEN '1' THEN true
        WHEN 'false' THEN false WHEN 'no' THEN false WHEN '0' THEN false END`
    case 'date':
      return `CASE WHEN ${t} ~ '${DATE}' AND pg_input_is_valid(${t}, 'date') THEN ${t}::date END`
    case 'instant':
      return `CASE WHEN ${t} ~ '${INSTANT}' AND pg_input_is_valid(${t}, 'timestamptz') THEN ${t}::timestamptz END`
  }
}

/** The new value of a column converted from `from` to a non-enum kind `to`. */
export const convertedValue = (from: TableColumnKind, to: Exclude<TableColumnKind, 'enum'>, ref: string): string =>
  to === 'text' ? textOf(from, ref) : parsedAs(to, textOf(from, ref))

/**
 * How text values map to a Choice column's codes. With choices given, a
 * value converts when it is a choice's code or label; without, each distinct
 * value becomes a choice (built by the caller from the column's values).
 */
export type ChoiceMapping = { values: string[]; codes: string[] }

export const mappingFromChoices = (choices: readonly TableChoice[]): ChoiceMapping => {
  const values: string[] = []
  const codes: string[] = []
  for (const choice of choices) {
    values.push(choice.code, choice.label)
    codes.push(choice.code, choice.code)
  }
  return { values, codes }
}
