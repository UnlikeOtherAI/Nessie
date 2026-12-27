import type { TableCellValue, TableChoice, TableRow } from '@nessie/schemas'
import { columnType, type ColumnType, type GridColumn } from './column-types'

// How a cell's value reads, and how what a person typed or pasted becomes a
// value of the column's type. Reading typed text into a type is a structural
// check on data, the same one an import makes; it is not intent detection.
// docs/plans/2026-11-17-team-databases/interface.md → "3. A table" (cells, editing)

/** A cell that could not be read: the refusal code whose sentence says why. */
export type CellParseError = 'invalid_value' | 'unknown_choice'
export type CellParse = { ok: true; value: TableCellValue } | { ok: false; code: CellParseError }

/** An untouched field must not revert a live update. A real edit still names the version it started on. */
export const tableEditBase = (original: TableRow, latest: TableRow, key: string, value: TableCellValue) =>
  original.id !== latest.id || value === (original.values[key] ?? null) || value === (latest.values[key] ?? null)
    ? null : original

const choicesOf = (column: GridColumn): TableChoice[] =>
  column.kind === 'enum' ? column.options.choices : []

const unitOf = (column: GridColumn): string | undefined =>
  column.kind === 'decimal' || column.kind === 'integer' ? column.options.unit : undefined

const scaleOf = (column: GridColumn): number | undefined =>
  column.kind === 'decimal' ? column.options.scale : undefined

/** A unit that is one symbol (£, $, €) goes before the figure; a word or % goes after it. */
const unitBefore = (unit: string): boolean => /^[^\p{L}\p{N}%\s]$/u.test(unit)

export const withUnit = (figure: string, unit: string | undefined): string => {
  if (!unit) return figure
  if (unitBefore(unit)) return figure.startsWith('-') ? `-${unit}${figure.slice(1)}` : `${unit}${figure}`
  return unit === '%' ? `${figure}%` : `${figure} ${unit}`
}

/** A figure in the reader's digits and separators, with the column's decimal places. */
export const formatNumber = (value: number | string, locale: string, scale?: number): string => {
  const number = typeof value === 'number' ? value : Number(value)
  if (!Number.isFinite(number)) return String(value)
  return new Intl.NumberFormat(locale, scale === undefined ? { maximumFractionDigits: 10 }
    : { minimumFractionDigits: scale, maximumFractionDigits: scale }).format(number)
}

/** `YYYY-MM-DD` as a calendar day, never shifted by the reader's time zone. */
const calendarDay = (value: string): Date | null => {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(value)
  if (!match) return null
  return new Date(Number(match[1]), Number(match[2]) - 1, Number(match[3]))
}

export const formatDate = (value: string, locale: string): string => {
  const day = calendarDay(value)
  return day ? new Intl.DateTimeFormat(locale, { dateStyle: 'medium' }).format(day) : value
}

export const formatInstant = (value: string, locale: string): string => {
  const at = new Date(value)
  return Number.isFinite(at.getTime())
    ? new Intl.DateTimeFormat(locale, { dateStyle: 'medium', timeStyle: 'short' }).format(at) : value
}

/** A choice's label for its code; the code itself when the choice has gone. */
export const choiceLabel = (column: GridColumn, code: string): string =>
  choicesOf(column).find((choice) => choice.code === code)?.label ?? code

/**
 * The text a cell shows. An empty cell is empty, never "null". A Yes/No and a
 * Choice are drawn rather than written, but this is still their text: it is
 * what is copied and what a screen reader reads. `yesNo` names yes and no in
 * the reader's language.
 */
export const formatCell = (
  column: GridColumn, value: TableCellValue | undefined, locale: string, yesNo: { yes: string; no: string },
): string => {
  if (value === null || value === undefined || value === '') return ''
  switch (columnType(column)) {
    case 'decimal': return withUnit(formatNumber(value as string | number, locale, scaleOf(column)), unitOf(column))
    case 'integer': return withUnit(formatNumber(value as number, locale, 0), unitOf(column))
    case 'boolean': return value === true ? yesNo.yes : yesNo.no
    case 'date': return formatDate(String(value), locale)
    case 'instant': return formatInstant(String(value), locale)
    case 'enum': return choiceLabel(column, String(value))
    default: return String(value)
  }
}

/** The text an editor opens with: the value as a person would type it again. */
export const editText = (column: GridColumn, value: TableCellValue | undefined, locale: string): string => {
  if (value === null || value === undefined) return ''
  switch (columnType(column)) {
    case 'decimal': {
      const separator = decimalSeparator(locale)
      return String(value).replace('.', separator)
    }
    case 'instant': return toLocalInput(String(value))
    case 'enum': return String(value)
    default: return String(value)
  }
}

/** A UTC instant as the `datetime-local` field wants it, in the reader's time. */
export const toLocalInput = (value: string): string => {
  const at = new Date(value)
  if (!Number.isFinite(at.getTime())) return ''
  const pad = (n: number) => String(n).padStart(2, '0')
  return `${at.getFullYear()}-${pad(at.getMonth() + 1)}-${pad(at.getDate())}T${pad(at.getHours())}:${
    pad(at.getMinutes())}`
}

export const decimalSeparator = (locale: string): string =>
  new Intl.NumberFormat(locale).formatToParts(1.5).find((part) => part.type === 'decimal')?.value ?? '.'

const groupSeparator = (locale: string): string =>
  new Intl.NumberFormat(locale).formatToParts(10_000).find((part) => part.type === 'group')?.value ?? ','

/** Take the column's unit off either end of what was typed. */
const stripUnit = (text: string, unit: string | undefined): string => {
  if (!unit) return text
  let out = text
  if (out.startsWith(unit)) out = out.slice(unit.length)
  else if (out.startsWith(`-${unit}`)) out = `-${out.slice(unit.length + 1)}`
  if (out.endsWith(unit)) out = out.slice(0, -unit.length)
  return out.trim()
}

/**
 * A typed figure as a plain decimal string ("1234.5"), whatever the reader's
 * separators: the locale's decimal mark is the decimal point, its group mark
 * and spaces are dropped. Where the locale's mark is a comma and only a point
 * was typed, the point is read as the decimal point, as people paste figures.
 */
export const normaliseFigure = (text: string, locale: string): string | null => {
  const decimal = decimalSeparator(locale)
  const group = groupSeparator(locale)
  let figure = text.replace(/[\s  ']/g, '')
  if (decimal !== '.' && !figure.includes(decimal) && (figure.match(/\./g) ?? []).length === 1) {
    figure = figure.replace('.', decimal)
  }
  if (group !== decimal) figure = figure.split(group).join('')
  if (decimal !== '.') figure = figure.replace(decimal, '.')
  figure = figure.replace(/^\+/, '')
  return /^-?(\d+(\.\d*)?|\.\d+)$/.test(figure) ? figure.replace(/\.$/, '') : null
}

const BOOLEAN_WORDS: Record<string, boolean> = { true: true, false: false, yes: true, no: false, '1': true, '0': false }

/** The order day, month and year are written in the reader's language. */
const dateOrder = (locale: string): Array<'day' | 'month' | 'year'> =>
  new Intl.DateTimeFormat(locale, { day: '2-digit', month: '2-digit', year: 'numeric' })
    .formatToParts(new Date(2001, 10, 22))
    .map((part) => part.type)
    .filter((type): type is 'day' | 'month' | 'year' => type === 'day' || type === 'month' || type === 'year')

const isRealDay = (year: number, month: number, day: number): boolean => {
  const date = new Date(year, month - 1, day)
  return date.getFullYear() === year && date.getMonth() === month - 1 && date.getDate() === day
}

const pad2 = (n: number): string => String(n).padStart(2, '0')

/** `2026-11-17`, or the reader's own way of writing a day ("17/11/2026", "11/17/2026", "17.11.2026"). */
export const parseDay = (text: string, locale: string): string | null => {
  const iso = /^(\d{4})-(\d{1,2})-(\d{1,2})$/.exec(text)
  if (iso) {
    const [year, month, day] = [Number(iso[1]), Number(iso[2]), Number(iso[3])]
    return isRealDay(year, month, day) ? `${year}-${pad2(month)}-${pad2(day)}` : null
  }
  const numbers = text.split(/[^\d]+/).filter(Boolean).map(Number)
  if (numbers.length !== 3) return null
  const order = dateOrder(locale)
  if (order.length !== 3) return null
  const parts = Object.fromEntries(order.map((name, index) => [name, numbers[index] ?? 0])) as Record<string, number>
  const year = (parts.year ?? 0) < 100 ? 2000 + (parts.year ?? 0) : parts.year ?? 0
  const month = parts.month ?? 0
  const day = parts.day ?? 0
  return isRealDay(year, month, day) ? `${year}-${pad2(month)}-${pad2(day)}` : null
}

/** A typed or picked date and time as a UTC instant; a bare day is midnight where the reader is. */
export const parseInstant = (text: string, locale: string): string | null => {
  if (/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(:\d{2}(\.\d+)?)?(Z|[+-]\d{2}:\d{2})?$/.test(text)) {
    const at = new Date(text)
    return Number.isFinite(at.getTime()) ? at.toISOString().replace(/\.000Z$/, 'Z') : null
  }
  const [dayPart, timePart] = text.split(/[\sT,]+(?=\d{1,2}:\d{2})/)
  const day = parseDay((dayPart ?? '').trim(), locale)
  if (!day) return null
  const time = /^(\d{1,2}):(\d{2})$/.exec((timePart ?? '00:00').trim())
  if (!time) return null
  const [year, month, date] = day.split('-').map(Number)
  const at = new Date(year ?? 0, (month ?? 1) - 1, date ?? 1, Number(time[1]), Number(time[2]))
  return Number.isFinite(at.getTime()) ? at.toISOString().replace(/\.000Z$/, 'Z') : null
}

/**
 * What a person typed or pasted, as a value of the column's type. Blank is an
 * empty cell. A text column takes the text as it is; the server checks the
 * shape of an email or a link.
 */
export const parseCellInput = (
  column: GridColumn, text: string, locale: string, yesNo: { yes: string; no: string },
): CellParse => {
  const type: ColumnType = columnType(column)
  if (type === 'multiline' || type === 'text') return { ok: true, value: text.trim() === '' ? null : text }
  const trimmed = text.trim()
  if (trimmed === '') return { ok: true, value: null }
  switch (type) {
    case 'decimal': {
      const figure = normaliseFigure(stripUnit(trimmed, unitOf(column)), locale)
      return figure === null ? { ok: false, code: 'invalid_value' } : { ok: true, value: figure }
    }
    case 'integer': {
      const figure = normaliseFigure(stripUnit(trimmed, unitOf(column)), locale)
      if (figure === null || !/^-?\d+$/.test(figure)) return { ok: false, code: 'invalid_value' }
      const number = Number(figure)
      return Number.isSafeInteger(number) ? { ok: true, value: number } : { ok: false, code: 'invalid_value' }
    }
    case 'boolean': {
      const word = trimmed.toLocaleLowerCase(locale)
      if (word === yesNo.yes.toLocaleLowerCase(locale)) return { ok: true, value: true }
      if (word === yesNo.no.toLocaleLowerCase(locale)) return { ok: true, value: false }
      const known = BOOLEAN_WORDS[word]
      return known === undefined ? { ok: false, code: 'invalid_value' } : { ok: true, value: known }
    }
    case 'date': {
      const day = parseDay(trimmed, locale)
      return day ? { ok: true, value: day } : { ok: false, code: 'invalid_value' }
    }
    case 'instant': {
      const at = parseInstant(trimmed, locale)
      return at ? { ok: true, value: at } : { ok: false, code: 'invalid_value' }
    }
    case 'enum': {
      const lower = trimmed.toLocaleLowerCase(locale)
      const choice = choicesOf(column).find((candidate) =>
        candidate.code === trimmed || candidate.label.toLocaleLowerCase(locale) === lower)
      return choice ? { ok: true, value: choice.code } : { ok: false, code: 'unknown_choice' }
    }
    default: return { ok: true, value: trimmed }
  }
}

/** A link's address, with a scheme when the cell holds a bare domain. */
export const linkHref = (value: string): string => /^[a-z][a-z0-9+.-]*:/i.test(value) ? value : `https://${value}`

/**
 * A cell's text on the clipboard: what pastes back into the same column
 * unchanged, here or in a spreadsheet. Dates go as `YYYY-MM-DD`, a choice by
 * its label, Yes/No in the reader's words.
 */
export const copyText = (
  column: GridColumn, value: TableCellValue | undefined, yesNo: { yes: string; no: string },
): string => {
  if (value === null || value === undefined) return ''
  switch (columnType(column)) {
    case 'boolean': return value === true ? yesNo.yes : yesNo.no
    case 'enum': return choiceLabel(column, String(value))
    default: return String(value)
  }
}
