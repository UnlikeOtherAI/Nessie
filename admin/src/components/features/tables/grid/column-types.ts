import type { TableColumn, TableColumnKind, TableTextFormat } from '@nessie/schemas'
import type { IconName } from '../../../primitives/icons'

// The eleven types a person picks, and the kind and format each one stores.
// docs/plans/2026-11-17-team-databases/data-and-queries.md → "Tables and columns"

export const COLUMN_TYPES = [
  'text', 'multiline', 'decimal', 'integer', 'boolean', 'date', 'instant', 'enum', 'email', 'url', 'phone',
] as const
export type ColumnType = (typeof COLUMN_TYPES)[number]

/** The column a grid draws: what the server serves, narrowed to what the grid reads. */
export type GridColumn = TableColumn

const TEXT_FORMAT_TYPES: Record<TableTextFormat, ColumnType> = {
  plain: 'text', multiline: 'multiline', email: 'email', url: 'url', phone: 'phone',
}

/** The type a person sees for a column. */
export const columnType = (column: Pick<TableColumn, 'kind' | 'options'>): ColumnType => {
  if (column.kind === 'text') {
    const format = (column.options as { format?: TableTextFormat }).format ?? 'plain'
    return TEXT_FORMAT_TYPES[format]
  }
  return column.kind
}

/** The kind a type is stored as, and its text format when it is text. */
export const typeStorage = (type: ColumnType): { kind: TableColumnKind; format?: TableTextFormat } => {
  switch (type) {
    case 'text': return { kind: 'text', format: 'plain' }
    case 'multiline': return { kind: 'text', format: 'multiline' }
    case 'email': return { kind: 'text', format: 'email' }
    case 'url': return { kind: 'text', format: 'url' }
    case 'phone': return { kind: 'text', format: 'phone' }
    default: return { kind: type }
  }
}

export const COLUMN_TYPE_ICONS: Record<ColumnType, IconName> = {
  text: 'textBlock', multiline: 'note', decimal: 'ruler', integer: 'ruler', boolean: 'squareCheck',
  date: 'calendar', instant: 'calendarClock', enum: 'list', email: 'mail', url: 'link', phone: 'phone',
}

/** A new column's width, before anybody drags it. */
export const DEFAULT_WIDTHS: Record<ColumnType, number> = {
  text: 200, multiline: 260, decimal: 130, integer: 120, boolean: 96, date: 140, instant: 190, enum: 160,
  email: 220, url: 220, phone: 160,
}
/** Room in a header beside its name: the type's icon, the menu's chevron and the padding. */
const HEADER_CHROME = 76
/** About one character of a header's name at its size and weight. */
const HEADER_CHARACTER = 8
const MAX_FIRST_WIDTH = 320

/** A column's width before anybody drags it: its type's, or wide enough to read its whole name. */
export const firstWidth = (column: Pick<TableColumn, 'name' | 'kind' | 'options'>): number =>
  Math.max(DEFAULT_WIDTHS[columnType(column)],
    Math.min(MAX_FIRST_WIDTH, column.name.length * HEADER_CHARACTER + HEADER_CHROME))
export const MIN_COLUMN_WIDTH = 60
export const MAX_COLUMN_WIDTH = 2_000

/** Numbers line up on the right. */
export const isNumericType = (type: ColumnType): boolean => type === 'decimal' || type === 'integer'
export const isDateType = (type: ColumnType): boolean => type === 'date' || type === 'instant'

/** The live columns in their order. */
export const liveColumns = (columns: readonly TableColumn[]): TableColumn[] =>
  columns.filter((column) => !column.removedAt).sort((a, b) => a.position - b.position)
