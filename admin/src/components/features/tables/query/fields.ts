import {
  TABLE_RESERVED_KEYS, type TableColumn, type TableColumnKind, type TableDetailResponse,
} from '@nessie/schemas'
import i18n from '../../../../i18n/i18n'
import { liveColumns, type GridColumn } from '../grid/column-types'

// What a query can name: the table's live columns by key, and the five fields
// every row has (`id`, `created_at`, …). Each comes with a column the cell
// formatter can read, so a condition's value is typed, parsed and shown the
// way the grid shows the same value.
// docs/plans/2026-11-17-team-databases/data-and-queries.md → "The query document"

export type QueryField = {
  key: string
  /** The column's name, or the reserved field's translated name. */
  name: string
  kind: TableColumnKind
  column: GridColumn
  reserved: boolean
}

/** Another table of the team, for "is in another table's column". */
export type OtherTable = { id: string; key: string; name: string }

const RESERVED_KINDS: Record<(typeof TABLE_RESERVED_KEYS)[number], TableColumnKind> = {
  id: 'text', created_at: 'instant', updated_at: 'instant', created_by: 'text', updated_by: 'text',
}

const reservedColumn = (key: (typeof TABLE_RESERVED_KEYS)[number]): GridColumn => ({
  id: '00000000-0000-4000-8000-000000000000', key, name: key, description: '', required: false, unique: false,
  position: 0, createdAt: '1970-01-01T00:00:00Z', createdBy: 'system', removedAt: null, removedBy: null,
  ...(RESERVED_KINDS[key] === 'instant'
    ? { kind: 'instant' as const, options: {} }
    : { kind: 'text' as const, options: { format: 'plain' as const } }),
}) as GridColumn

/** A table's live columns, then its reserved fields, by key. */
export const queryFields = (columns: readonly TableColumn[]): Map<string, QueryField> => {
  const fields = new Map<string, QueryField>()
  for (const column of liveColumns(columns)) {
    fields.set(column.key, { key: column.key, name: column.name, kind: column.kind, column, reserved: false })
  }
  for (const key of TABLE_RESERVED_KEYS) {
    fields.set(key, { key, name: i18n.t(`tablesQuery:fields.${key}`), kind: RESERVED_KINDS[key],
      column: reservedColumn(key), reserved: true })
  }
  return fields
}

/** The fields a person picks from: the live columns, in order. */
export const pickableFields = (fields: ReadonlyMap<string, QueryField>): QueryField[] =>
  [...fields.values()].filter((field) => !field.reserved)

export const detailFields = (detail: TableDetailResponse) => queryFields(detail.columns)

export const isTemporalKind = (kind: TableColumnKind): boolean => kind === 'date' || kind === 'instant'
export const isNumberKind = (kind: TableColumnKind): boolean => kind === 'integer' || kind === 'decimal'

/** The reader's language, for numbers, dates and lists. */
export const readerLocale = (): string => i18n.resolvedLanguage ?? i18n.language

export const yesNoWords = (): { yes: string; no: string } =>
  ({ yes: i18n.t('tablesGrid:grid.yes'), no: i18n.t('tablesGrid:grid.no') })
