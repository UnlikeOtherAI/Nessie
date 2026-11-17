import {
  TABLE_FIXED_LIMITS,
  type TableChoice, type TableColumnDefinition, type TableColumnUpdate,
} from '@nessie/schemas'
import { columnType, typeStorage, type ColumnType, type GridColumn } from './column-types'

// What the column dialog holds while a person fills it in, and the request it
// becomes: a new column, or the changes to one that exists.
// docs/plans/2026-11-17-team-databases/interface.md → "5. Add or edit a column"

/** A choice as edited: an existing one keeps its code, a new one gets one when the column is saved. */
export type ChoiceDraft = { code: string | null; label: string; key: string }

export type ColumnDraft = {
  name: string
  type: ColumnType
  unit: string
  /** Decimal places, as typed; blank leaves the number as it comes. */
  scale: string
  choices: ChoiceDraft[]
  description: string
  required: boolean
  unique: boolean
}

let nextChoiceKey = 0
/** A key for a choice row in the editor, stable while it is reordered. */
export const choiceRowKey = (): string => { nextChoiceKey += 1; return `choice-${nextChoiceKey}` }

export const emptyDraft = (): ColumnDraft => ({
  name: '', type: 'text', unit: '', scale: '', choices: [], description: '', required: false, unique: false,
})

export const draftOf = (column: GridColumn): ColumnDraft => ({
  name: column.name,
  type: columnType(column),
  unit: column.kind === 'decimal' || column.kind === 'integer' ? column.options.unit ?? '' : '',
  scale: column.kind === 'decimal' && column.options.scale !== undefined ? String(column.options.scale) : '',
  choices: column.kind === 'enum'
    ? column.options.choices.map((choice) => ({ code: choice.code, label: choice.label, key: choiceRowKey() })) : [],
  description: column.description,
  required: column.required,
  unique: column.unique,
})

/**
 * A choice's code, made from its label once, when the choice is created: the
 * label in lower case with every other character a `_`, unique in the column.
 */
export const choiceCode = (label: string, taken: ReadonlySet<string>): string => {
  const base = label.normalize('NFKD').replace(/[̀-ͯ]/g, '').toLowerCase()
    .replace(/[^a-z0-9]+/g, '_').replace(/^_+|_+$/g, '').slice(0, 56) || 'choice'
  const start = /^[a-z0-9]/.test(base) ? base : `c_${base}`
  let code = start
  for (let n = 2; taken.has(code); n += 1) code = `${start}_${n}`
  return code
}

/** The choices with a code each, in the order shown; blank rows are left out. */
export const draftChoices = (choices: readonly ChoiceDraft[]): TableChoice[] => {
  const taken = new Set(choices.map((choice) => choice.code).filter((code): code is string => code !== null))
  return choices.filter((choice) => choice.label.trim() !== '').slice(0, TABLE_FIXED_LIMITS.maxChoices)
    .map((choice) => {
      if (choice.code) return { code: choice.code, label: choice.label.trim() }
      const code = choiceCode(choice.label, taken)
      taken.add(code)
      return { code, label: choice.label.trim() }
    })
}

/** What is wrong with a draft before it is sent, as the keys of the dialog's own sentences. */
export type DraftProblem = 'name' | 'choices' | 'scale'

export const draftProblems = (draft: ColumnDraft): DraftProblem[] => {
  const problems: DraftProblem[] = []
  if (!draft.name.trim()) problems.push('name')
  if (draft.type === 'enum' && draftChoices(draft.choices).length === 0) problems.push('choices')
  if (draft.type === 'decimal' && draft.scale.trim() !== '') {
    const scale = Number(draft.scale)
    if (!Number.isInteger(scale) || scale < 0 || scale > 10) problems.push('scale')
  }
  return problems
}

const draftOptions = (draft: ColumnDraft): Record<string, unknown> => {
  const unit = draft.unit.trim() ? { unit: draft.unit.trim().slice(0, 40) } : {}
  switch (draft.type) {
    case 'decimal': return { ...unit, ...(draft.scale.trim() !== '' ? { scale: Number(draft.scale) } : {}) }
    case 'integer': return unit
    case 'enum': return { choices: draftChoices(draft.choices) }
    case 'boolean': case 'date': case 'instant': return {}
    default: return { format: typeStorage(draft.type).format }
  }
}

/** A new column from the dialog. */
export const definitionOf = (draft: ColumnDraft): TableColumnDefinition => ({
  name: draft.name.trim(),
  kind: typeStorage(draft.type).kind,
  options: draftOptions(draft),
  ...(draft.description.trim() ? { description: draft.description.trim() } : {}),
  required: draft.required,
  unique: draft.unique,
}) as TableColumnDefinition

/** Whether the draft changes how the column's values are stored, so values may have to convert. */
export const changesKind = (column: GridColumn, draft: ColumnDraft): boolean =>
  typeStorage(draft.type).kind !== column.kind

/**
 * The changes the dialog makes to a column that exists, and nothing it left
 * alone. `emptyUnconvertible` is sent only after the person has seen how many
 * values a type change empties and pressed the button that says so.
 */
export const updateOf = (column: GridColumn, draft: ColumnDraft, emptyUnconvertible = false): TableColumnUpdate => {
  const before = draftOf(column)
  const update: TableColumnUpdate = {}
  if (draft.name.trim() !== column.name) update.name = draft.name.trim()
  if (draft.description.trim() !== column.description) update.description = draft.description.trim()
  if (draft.required !== column.required) update.required = draft.required
  if (draft.unique !== column.unique) update.unique = draft.unique
  const typeChanged = draft.type !== before.type
  if (typeChanged) update.kind = typeStorage(draft.type).kind
  const options = draftOptions(draft)
  if (typeChanged || JSON.stringify(options) !== JSON.stringify(draftOptions(before))) {
    update.options = options as TableColumnUpdate['options']
  }
  if (emptyUnconvertible) update.emptyUnconvertible = true
  return update
}
