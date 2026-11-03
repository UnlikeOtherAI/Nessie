import { createRequire } from 'node:module'
import type { Readable } from 'node:stream'
import type ExcelJS from 'exceljs'
import type { TaskSetSource } from '@nessie/schemas'
import {
  TASK_SET_SOURCE_LIMITS, TaskSetSourceError, taskSetHeaders, taskSetTableRecord,
  type TaskSetSourceRecord,
} from './task-set-records.js'
import { readTaskSetExcelRows } from './task-set-xlsx.js'
import { assertWorkbookBudget, withTaskSetSourceFile } from './task-set-source-file.js'

export const taskSetExcelValue = (cell: ExcelJS.Cell): unknown => {
  const value = cell.value
  if (value === null || typeof value !== 'object') return value
  if (value instanceof Date) return value.toISOString()
  if ('formula' in value || 'sharedFormula' in value) {
    if (value.result === undefined || (typeof value.result === 'object' && value.result !== null)) {
      throw new TaskSetSourceError('invalid_input', 'A formula has no cached result; recalculate and save the source workbook.')
    }
    return { formula: cell.formula, value: value.result }
  }
  if ('richText' in value) return value.richText.map((part) => part.text).join('')
  if ('hyperlink' in value) return { text: value.text, hyperlink: value.hyperlink }
  if ('error' in value) throw new TaskSetSourceError('invalid_input', `The source contains an Excel error (${value.error}).`)
  throw new TaskSetSourceError('invalid_input', 'The source contains an unsupported Excel cell value.')
}

export async function* taskSetExcelRecords(
  stream: Readable, source: TaskSetSource,
): AsyncGenerator<TaskSetSourceRecord> {
  const selectedSheet = source.selection.sheet
  if (!selectedSheet) throw new TaskSetSourceError('invalid_mapping', 'Choose the source worksheet explicitly.')
  yield* withTaskSetSourceFile(stream, async function* (path) {
    await assertWorkbookBudget(path)
    let headers: string[] | null = null
    const headerRow = source.selection.headerRow
    let lastRow = 0
    for await (const row of readTaskSetExcelRows(path, selectedSheet)) {
      for (let blank = lastRow + 1; blank < row.number; blank++) {
        if (headerRow && blank <= headerRow) continue
        const locator = `${selectedSheet}!${blank}`
        const values = headers ? headers.map(() => null) : []
        yield { ordinal: blank, value: taskSetTableRecord(values, headers, locator), columns: values, locator }
      }
      lastRow = row.number
      if (row.cellCount > TASK_SET_SOURCE_LIMITS.columns) {
        throw new TaskSetSourceError('input_too_large', 'The source worksheet has too many columns.')
      }
      const values = Array.from({ length: row.cellCount }, (_, index) => taskSetExcelValue(row.getCell(index + 1)))
      if (row.number === headerRow) { headers = taskSetHeaders(values); continue }
      if (headerRow && row.number < headerRow) continue
      const locator = `${selectedSheet}!${row.number}`
      yield { ordinal: row.number, value: taskSetTableRecord(values, headers, locator), columns: values, locator }
    }
    if (headerRow && (!headers || lastRow < headerRow)) {
      throw new TaskSetSourceError('invalid_mapping', 'The selected worksheet header does not exist.')
    }
  })
}

type SqlValue = string | number | bigint | null | Uint8Array
type Statement = {
  all(...parameters: SqlValue[]): Record<string, SqlValue>[]
  iterate(...parameters: SqlValue[]): IterableIterator<Record<string, SqlValue>>
  setReadBigInts(value: boolean): void
}
type Database = { prepare(sql: string): Statement; exec(sql: string): void; close(): void }
type Sqlite = { DatabaseSync: new (path: string, options: { readOnly: boolean; allowExtension: boolean }) => Database }

const quoteSqlIdentifier = (identifier: string): string => `"${identifier.replace(/"/g, '""')}"`
const jsonSqlValue = (value: SqlValue): unknown => {
  if (typeof value === 'bigint') return value.toString()
  if (value instanceof Uint8Array) return { encoding: 'base64', data: Buffer.from(value).toString('base64') }
  return value
}

export async function* taskSetSqliteRecords(
  stream: Readable, source: TaskSetSource,
): AsyncGenerator<TaskSetSourceRecord> {
  const table = source.selection.table
  if (!table) throw new TaskSetSourceError('invalid_mapping', 'Choose the SQLite source table explicitly.')
  yield* withTaskSetSourceFile(stream, async function* (path) {
    // Node 22.13+ supplies this runtime. The narrow type keeps Node-20 declaration packages usable.
    const { DatabaseSync } = createRequire(import.meta.url)('node:sqlite') as Sqlite
    const db = new DatabaseSync(path, { readOnly: true, allowExtension: false })
    try {
      db.exec('PRAGMA query_only = ON; PRAGMA trusted_schema = OFF')
      const tables = db.prepare('PRAGMA table_list').all()
      const selected = tables.find((entry) => entry.name === table && entry.schema === 'main')
      if (!selected || selected.type !== 'table' || table.startsWith('sqlite_')) {
        throw new TaskSetSourceError('invalid_mapping', 'Choose an ordinary SQLite table; views and virtual tables are unsupported.')
      }
      const columns = db.prepare(`PRAGMA table_xinfo(${quoteSqlIdentifier(table)})`).all()
      if (!columns.length || columns.length > TASK_SET_SOURCE_LIMITS.columns) {
        throw new TaskSetSourceError('input_too_large', 'The SQLite table column count exceeds the supported limit.')
      }
      if (columns.some((column) => Number(column.hidden) !== 0)) {
        throw new TaskSetSourceError('invalid_mapping', 'Generated and hidden SQLite columns are unsupported.')
      }
      const names = columns.map((column) => String(column.name))
      const primary = columns.filter((column) => Number(column.pk) > 0)
        .sort((a, b) => Number(a.pk) - Number(b.pk)).map((column) => String(column.name))
      const rowid = ['_rowid_', 'rowid', 'oid'].find((candidate) => !names.some((name) =>
        name.toLowerCase() === candidate))
      if (!primary.length && (!rowid || Number(selected.wr) !== 0)) {
        throw new TaskSetSourceError('invalid_mapping', 'The SQLite table needs an unambiguous primary key or rowid.')
      }
      if (Number(selected.wr) === 0 && !rowid && columns.some((column) =>
        Number(column.pk) > 0 && Number(column.notnull) === 0
          && !(primary.length === 1 && String(column.type).toUpperCase() === 'INTEGER'))) {
        throw new TaskSetSourceError('invalid_mapping', 'A nullable primary key needs an accessible rowid for stable order.')
      }
      const order = primary.map(quoteSqlIdentifier)
      if (Number(selected.wr) === 0 && rowid) order.push(quoteSqlIdentifier(rowid))
      const statement = db.prepare(
        `SELECT ${names.map(quoteSqlIdentifier).join(',')} FROM ${quoteSqlIdentifier(table)} ORDER BY ${order.join(',')}`,
      )
      statement.setReadBigInts(true)
      let ordinal = 0
      for (const row of statement.iterate()) {
        ordinal++
        const value = Object.fromEntries(names.map((name) => [name, jsonSqlValue(row[name] ?? null)]))
        const identity = primary.length ? JSON.stringify(primary.map((name) => value[name])) : String(ordinal)
        yield { ordinal, value, columns: names.map((name) => value[name]), locator: `${table}:${identity}` }
      }
    } finally { db.close() }
  })
}
