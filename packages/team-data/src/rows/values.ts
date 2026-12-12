import {
  TABLE_FIXED_LIMITS,
  type TableCellValue,
  type TableColumn,
  type TableRefusal,
  type TableRefusalCode,
} from '@nessie/schemas'

// Checking and normalising one cell a caller wrote, per kind. A value is the
// column's own type or it is refused, naming the column and the rule; nothing
// is guessed. Parsing is a structural check on data, never intent detection.
// docs/plans/2026-11-17-team-databases/data-and-queries.md → "Tables and columns", "Row writes"

/** What one cell becomes: the parameter to bind, or why it was refused. */
export type CellCheck = { ok: true; value: string | number | boolean | null } | { ok: false; refusal: TableRefusal }

type CellColumn = Pick<TableColumn, 'key' | 'name' | 'kind' | 'options' | 'required'>

const INTEGER = /^[+-]?\d{1,16}$/
const DECIMAL = /^[+-]?(\d+(\.\d*)?|\.\d+)([eE][+-]?\d{1,3})?$/
const DATE = /^(\d{4})-(\d{2})-(\d{2})$/
const INSTANT = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(:\d{2}(\.\d{1,6})?)?(Z|[+-]\d{2}:?\d{2})$/i
const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/

const fail = (code: TableRefusalCode, path: string, message: string, alternatives?: string[]): CellCheck =>
  ({ ok: false, refusal: { code, path, message, ...(alternatives ? { alternatives } : {}) } })

const isCalendarDate = (value: string): boolean => {
  const match = DATE.exec(value)
  if (!match) return false
  const [year, month, day] = [Number(match[1]), Number(match[2]), Number(match[3])]
  const date = new Date(Date.UTC(year, month - 1, day))
  return year >= 1 && date.getUTCFullYear() === year && date.getUTCMonth() === month - 1 && date.getUTCDate() === day
}

const isWebAddress = (value: string): boolean => {
  try {
    const url = new URL(value)
    return url.protocol === 'http:' || url.protocol === 'https:'
  } catch {
    return false
  }
}

const checkText = (column: CellColumn, value: TableCellValue, path: string): CellCheck => {
  if (typeof value !== 'string' && typeof value !== 'number') {
    return fail('invalid_value', path, `"${column.name}" holds text.`)
  }
  const text = String(value).normalize('NFC')
  if (text === '') return { ok: true, value: null }
  if (Buffer.byteLength(text, 'utf8') > TABLE_FIXED_LIMITS.maxCellTextBytes) {
    return fail('limit_cell_text', path, `A cell holds at most 32 KiB of text; this value in "${column.name}" is longer.`)
  }
  const format = column.kind === 'text' && 'format' in column.options ? column.options.format : 'plain'
  if (format === 'email' && !EMAIL.test(text)) {
    return fail('invalid_value', path, `"${column.name}" holds email addresses, like name@example.com.`)
  }
  if (format === 'url' && !isWebAddress(text)) {
    return fail('invalid_value', path, `"${column.name}" holds web addresses starting with https:// or http://.`)
  }
  return { ok: true, value: text }
}

const checkKind = (column: CellColumn, value: TableCellValue, path: string): CellCheck => {
  switch (column.kind) {
    case 'text':
      return checkText(column, value, path)
    case 'integer': {
      const text = typeof value === 'number' ? String(value) : typeof value === 'string' ? value.trim() : ''
      const number = Number(text)
      if (!INTEGER.test(text) || !Number.isSafeInteger(number)) {
        return fail('invalid_value', path, `"${column.name}" holds whole numbers, like 42.`)
      }
      return { ok: true, value: number }
    }
    case 'decimal': {
      const text = typeof value === 'number' ? String(value) : typeof value === 'string' ? value.trim() : ''
      if (!DECIMAL.test(text)) return fail('invalid_value', path, `"${column.name}" holds numbers, like "12.50".`)
      return { ok: true, value: text }
    }
    case 'boolean':
      if (typeof value !== 'boolean') return fail('invalid_value', path, `"${column.name}" holds true or false.`)
      return { ok: true, value }
    case 'date':
      if (typeof value !== 'string' || !isCalendarDate(value)) {
        return fail('invalid_value', path, `"${column.name}" holds dates as YYYY-MM-DD, like "2026-11-17".`)
      }
      return { ok: true, value }
    case 'instant': {
      const time = typeof value === 'string' && INSTANT.test(value) ? new Date(value) : null
      if (!time || Number.isNaN(time.getTime()) || time.getUTCFullYear() < 1 || time.getUTCFullYear() > 9999) {
        return fail('invalid_value', path,
          `"${column.name}" holds a date and time with its zone, like "2026-11-17T09:30:00Z".`)
      }
      return { ok: true, value: time.toISOString() }
    }
    case 'enum': {
      const codes = 'choices' in column.options ? column.options.choices.map((choice) => choice.code) : []
      if (typeof value !== 'string' || !codes.includes(value)) {
        return fail('unknown_choice', path, `"${column.name}" takes one of its choices, by code.`, codes)
      }
      return { ok: true, value }
    }
  }
}

/** One cell: empty (`null`, or empty text), or a value of the column's kind. */
export const checkCell = (column: CellColumn, value: TableCellValue, path: string): CellCheck => {
  const check = value === null || value === '' ? { ok: true as const, value: null } : checkKind(column, value, path)
  if (check.ok && check.value === null && column.required) {
    return fail('required_value', path, `"${column.name}" needs a value in every row.`)
  }
  return check
}
