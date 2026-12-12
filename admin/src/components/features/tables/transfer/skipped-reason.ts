import type { TableColumn, TableImportSkippedRow } from '@nessie/schemas'
import i18n from '../../../../i18n/i18n'
import { columnType, type ColumnType } from '../grid/column-types'

// Why an import left a row out, said from the column it was going into: what
// that column takes ("Seats takes whole numbers."), or that the value is longer
// than it allows. The generic sentence stays only when the column's type is
// not known. The See why list and the downloaded CSV say the same.
// docs/plans/2026-11-17-team-databases/build.md → "What the polish tranche handed on"

/** A value of the wrong form for its column: the server names the rule by these codes. */
const WRONG_FORM = new Set<string>([
  'invalid_value', 'invalid_value_integer', 'invalid_value_decimal', 'invalid_value_boolean', 'invalid_value_date',
  'invalid_value_instant', 'invalid_value_email', 'invalid_value_url', 'invalid_value_phone', 'kind_mismatch',
  'unknown_choice',
])

/** The types whose sentence says what the column takes; plain and long text take any text. */
const TAKES: Partial<Record<ColumnType, string>> = {
  integer: 'integer', decimal: 'decimal', boolean: 'boolean', date: 'date', instant: 'instant', enum: 'enum',
  email: 'email', url: 'url', phone: 'phone',
}

/** The column a skipped row names, by its key. */
export const skippedColumn = (
  row: TableImportSkippedRow, columns: readonly TableColumn[],
): TableColumn | null => (row.column ? columns.find((column) => column.key === row.column) ?? null : null)

/** The column's name as the table shows it; its key when the column is gone. */
export const columnName = (row: TableImportSkippedRow, columns: readonly TableColumn[]): string =>
  skippedColumn(row, columns)?.name ?? row.column ?? ''

export const skippedReason = (row: TableImportSkippedRow, columns: readonly TableColumn[]): string => {
  const column = skippedColumn(row, columns)
  const generic = (): string => i18n.t(`tables:refusals.${row.reason}`, { count: 0, alternatives: '' })
  if (!column) return WRONG_FORM.has(row.reason) ? i18n.t('tables:refusals.invalid_value') : generic()
  if (row.reason === 'limit_cell_text') {
    return i18n.t('tablesTransfer:import.skipped.tooLong', { column: column.name })
  }
  if (!WRONG_FORM.has(row.reason)) return generic()
  const takes = TAKES[columnType(column)]
  return takes ? i18n.t(`tablesTransfer:import.skipped.takes.${takes}`, { column: column.name })
    : i18n.t('tables:refusals.invalid_value')
}
