import { ApiClientError } from '@nessie/client-core'
import type { TableRefusal, TableRefusalCode } from '@nessie/schemas'
import i18n from '../../../../i18n/i18n'
import { tableRefusal } from '../refusals'
import { columnType, typeStorage, type GridColumn } from './column-types'

// The line under an editor when a value does not fit: "That isn't a number.",
// "Choose one of the choices.", "Another row already has this value.", "This
// column can't be empty." Each comes from the refusal's code, never from the
// server's own words. docs/plans/2026-11-17-team-databases/interface.md → "A value that does not fit"

/** The column a value was meant for, as the per-type sentences name it. */
const target = (column: GridColumn): string => {
  const storage = typeStorage(columnType(column))
  return storage.kind === 'text' && storage.format && storage.format !== 'plain' && storage.format !== 'multiline'
    ? storage.format : storage.kind
}

/** The sentence for a refused value of `column`, by its refusal code. */
export const valueRefusalSentence = (code: TableRefusalCode | string, column: GridColumn): string => {
  if (code === 'invalid_value') {
    const key = `tables:refusals.invalid_value_${target(column)}`
    if (i18n.exists(key)) return i18n.t(key)
  }
  const key = `tables:refusals.${code}`
  return i18n.exists(key) ? i18n.t(key, { count: 0, alternatives: '' }) : i18n.t('tables:refusals.generic')
}

/** A row's refused outcome, as the sentence for the column it named. */
export const outcomeRefusalSentence = (refusal: TableRefusal, column: GridColumn): string =>
  valueRefusalSentence(refusal.code, column)

/** The ids of the rows a refusal names (a type change, `required`, `unique`): up to 100, for "Show these rows". */
export const refusalRowIds = (error: unknown): string[] => {
  if (!(error instanceof ApiClientError)) return []
  const details = error.details as { rowIds?: unknown } | null | undefined
  return Array.isArray(details?.rowIds) ? details.rowIds.filter((id): id is string => typeof id === 'string') : []
}

/** The count and examples a column refusal carries beside its code. */
export const columnRefusal = (error: unknown) => {
  const refusal = tableRefusal(error)
  return refusal ? { ...refusal, rowIds: refusalRowIds(error) } : null
}
