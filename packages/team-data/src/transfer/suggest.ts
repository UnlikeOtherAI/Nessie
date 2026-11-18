import type {
  TableColumnKind, TableColumnOptions, TableImportProposedColumn, TableImportTypeReason,
} from '@nessie/schemas'

import { choiceCodeFromLabel, keyFromName, uniqueKey } from '../catalog/names.js'
import { checkCell } from '../rows/values.js'
import { cellText, importValue, isEmptyCell } from './cells.js'
import type { TableImportCell } from './source.js'

// The type an import proposes for a column, from the values in the sampled
// rows. A structural check on data, run through the same per-kind rules the
// row writer applies, so a suggested type is one every sampled value passes.
// docs/plans/2026-11-17-team-databases/data-and-queries.md → "Import"

/** A Choice holds at most this many distinct values, and only when some of them repeat. */
const MAX_SUGGESTED_CHOICES = 12
const MAX_CHOICE_LABEL = 200
const MAX_SAMPLE = 500

type Typed = { kind: TableColumnKind; options: TableColumnOptions; reason: TableImportTypeReason }

/** Tried in order; the first every value passes wins. Whole number before Number, so 42 is not 12.5. */
const TYPED: readonly Typed[] = [
  { kind: 'integer', options: {}, reason: 'every_value_integer' },
  { kind: 'decimal', options: {}, reason: 'every_value_decimal' },
  { kind: 'date', options: {}, reason: 'every_value_date' },
  { kind: 'instant', options: {}, reason: 'every_value_instant' },
  { kind: 'boolean', options: {}, reason: 'every_value_boolean' },
]
const SHAPED: readonly Typed[] = [
  { kind: 'text', options: { format: 'email' }, reason: 'every_value_email' },
  { kind: 'text', options: { format: 'url' }, reason: 'every_value_url' },
]
const TEXT: Typed = { kind: 'text', options: { format: 'plain' }, reason: 'text' }

const everyPasses = (type: Typed, values: readonly TableImportCell[]): boolean => {
  const column: Parameters<typeof checkCell>[0] = {
    key: 'value', name: 'value', kind: type.kind, options: type.options, required: false,
  }
  return values.every((value) => checkCell(column, importValue(column, value), '').ok)
}

/** At most 12 distinct values, at least one of them repeated. */
const choices = (values: readonly TableImportCell[]): Typed | null => {
  const labels: string[] = []
  const seen = new Set<string>()
  for (const value of values) {
    const label = cellText(value).trim()
    if (label.length > MAX_CHOICE_LABEL) return null
    if (seen.has(label)) continue
    seen.add(label)
    labels.push(label)
    if (labels.length > MAX_SUGGESTED_CHOICES) return null
  }
  if (labels.length >= values.length) return null
  const taken = new Set<string>()
  const options = { choices: labels.map((label) => {
    const code = choiceCodeFromLabel(label, taken)
    taken.add(code)
    return { code, label }
  }) }
  return { kind: 'enum', options, reason: 'few_repeating_values' }
}

/** The proposed type for a column whose sampled values are these. An empty column is Text. */
export const suggestType = (sampled: readonly TableImportCell[]): Typed => {
  const values = sampled.filter((value) => !isEmptyCell(value))
  if (values.length === 0) return TEXT
  return TYPED.find((type) => everyPasses(type, values))
    ?? choices(values)
    ?? SHAPED.find((type) => everyPasses(type, values))
    ?? TEXT
}

/** A heading as a column's name: trimmed, at most 200 characters, `Column 3` when it is empty. */
export const columnNameOf = (heading: string, index: number): string =>
  heading.trim().slice(0, 200).trim() || `Column ${index + 1}`

/** One proposed column; `taken` collects the keys already proposed so each is unique. */
export const proposeColumn = (
  heading: string, index: number, sampled: readonly TableImportCell[], taken: Set<string>,
): TableImportProposedColumn => {
  const name = columnNameOf(heading, index)
  const key = uniqueKey(keyFromName(name, 'column'), taken, 'column')
  taken.add(key)
  const type = suggestType(sampled)
  const samples = sampled.filter((value) => !isEmptyCell(value)).slice(0, 3)
    .map((value) => cellText(value).slice(0, MAX_SAMPLE))
  return {
    source: index, heading: heading.slice(0, 1_000), name, key, kind: type.kind, options: type.options,
    reason: type.reason, samples,
  }
}
