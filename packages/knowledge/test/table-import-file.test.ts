import assert from 'node:assert/strict'
import test from 'node:test'
import { Readable } from 'node:stream'
import ExcelJS from 'exceljs'

import { openTableImportFile, tableImportFormatOf, TableImportFileError } from '../src/table-import-file.js'

// The reader Tables imports through: a workbook's sheets, its rows as cells
// (dates as dates, formulas as their saved results), a CSV's rows, and a file
// it cannot read answered as `unreadable_file`.

const collect = async (rows: AsyncIterable<unknown[]>): Promise<unknown[][]> => {
  const all: unknown[][] = []
  for await (const row of rows) all.push(row)
  return all
}

const workbookBytes = async (): Promise<Buffer> => {
  const workbook = new ExcelJS.Workbook()
  workbook.addWorksheet('Notes').addRow(['Only notes'])
  const venues = workbook.addWorksheet('Venues')
  venues.addRow(['Name', 'Seats', 'Opened', 'Seen', 'Open', 'Total', 'Site'])
  venues.addRow(['Hall', 120, new Date('2026-02-28T00:00:00Z'), new Date('2026-11-17T09:30:00Z'), true,
    { formula: 'B2*2', result: 240 }, { text: 'Hall site', hyperlink: 'https://hall.example' }])
  venues.addRow([])
  venues.addRow(['Barn', 80, null, null, false, { formula: 'B4*2', result: 160 }, null])
  return Buffer.from(await workbook.xlsx.writeBuffer())
}

test('a workbook lists its sheets and reads the chosen one as cells', async () => {
  const bytes = await workbookBytes()
  const file = openTableImportFile({ format: 'xlsx', open: async () => Readable.from([bytes]) })
  assert.deepEqual(await file.sheets(), ['Notes', 'Venues'])
  const rows = await collect(file.rows('Venues'))
  assert.deepEqual(rows[0], ['Name', 'Seats', 'Opened', 'Seen', 'Open', 'Total', 'Site'])
  assert.deepEqual(rows[1], ['Hall', 120, '2026-02-28', '2026-11-17T09:30:00.000Z', true, 240, 'Hall site'])
  assert.equal(rows.length, 4, 'a blank row keeps its place, so row numbers match the sheet')
  assert.deepEqual(rows[3]?.slice(0, 2), ['Barn', 80])
  assert.deepEqual((await collect(file.rows('Notes')))[0], ['Only notes'])
})

test('a CSV and a TSV are read as text, quoted fields and all', async () => {
  const csv = openTableImportFile({ format: 'csv',
    open: async () => Readable.from([Buffer.from('﻿Name,Note\r\n"Hall","Big, bright"\r\nBarn,"said ""hi"""\r\n')]) })
  assert.deepEqual(await csv.sheets(), [])
  assert.deepEqual(await collect(csv.rows(null)), [['Name', 'Note'], ['Hall', 'Big, bright'], ['Barn', 'said "hi"']])
  const tsv = openTableImportFile({ format: 'tsv', open: async () => Readable.from([Buffer.from('a\tb\n1\t2\n')]) })
  assert.deepEqual(await collect(tsv.rows(null)), [['a', 'b'], ['1', '2']])
})

test('bytes that are not a workbook are an unreadable file', async () => {
  const file = openTableImportFile({ format: 'xlsx', open: async () => Readable.from([Buffer.from('not a zip')]) })
  await assert.rejects(file.sheets(), (error) => error instanceof TableImportFileError && error.code === 'unreadable_file')
  await assert.rejects(collect(file.rows('Sheet1')),
    (error) => error instanceof TableImportFileError && error.code === 'unreadable_file')
})

test('the format comes from the name, then the type', () => {
  assert.equal(tableImportFormatOf('Venues.CSV'), 'csv')
  assert.equal(tableImportFormatOf('venues.tsv'), 'tsv')
  assert.equal(tableImportFormatOf('venues.xlsx'), 'xlsx')
  assert.equal(tableImportFormatOf('download', 'text/csv; charset=utf-8'), 'csv')
  assert.equal(tableImportFormatOf('venues.xls'), null)
  assert.equal(tableImportFormatOf('photo.png', 'image/png'), null)
})
