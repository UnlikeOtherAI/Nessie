import assert from 'node:assert/strict'
import { createReadStream } from 'node:fs'
import { createHash } from 'node:crypto'
import { createRequire } from 'node:module'
import { readSpreadsheetSections } from '../src/documents/spreadsheet-sections.ts'
import { withDocumentFile } from '../src/documents/source.ts'

// Independent, streaming ExcelJS reference. Hashes and counts only; never print cell values.
const require = createRequire(new URL('../../packages/knowledge/package.json', import.meta.url))
const ExcelJS = require('exceljs')
const source = process.argv[2]
if (!source) throw new Error('Pass a local XLSX source path.')
const requested = new Set((process.argv[3] ?? '1,2,36790,73580').split(',').map(Number))
const digest = values => createHash('sha256').update(JSON.stringify(values)).digest('hex')
const prefixValues = text => {
  const values = []
  let value = ''
  let quoted = false
  for (let index = 0; index < text.length; index++) {
    const character = text[index]
    if (character === '"') {
      if (quoted && text[index + 1] === '"') { value += '"'; index++ }
      else quoted = !quoted
    } else if (character === ',' && !quoted) {
      values.push(value); value = ''
      if (values.length === 3) return values
    } else if (character !== '\n' || quoted) value += character
  }
  values.push(value)
  return values.slice(0, 3)
}
const expected = new Map()
let expectedRows = 0
let sheetIndex = 0
for await (const sheet of new ExcelJS.stream.xlsx.WorkbookReader(source, {
  entries: 'emit', sharedStrings: 'cache', styles: 'cache', hyperlinks: 'ignore', worksheets: 'emit',
})) {
  sheetIndex++
  for await (const row of sheet) {
    if (sheetIndex !== 1) continue
    expectedRows = row.number
    if (requested.has(row.number)) expected.set(row.number,
      digest([1, 2, 3].map(column => row.getCell(column).text)))
  }
}
const actual = new Map()
let rows = 0
let actualSheet = 0
await withDocumentFile(createReadStream(source), 128 * 1024 * 1024, path => readSpreadsheetSections(path, async text => {
  if (text.startsWith('# ')) { actualSheet++; return }
  if (actualSheet !== 1 || text === '\n') return
  rows++
  if (requested.has(rows)) actual.set(rows, digest(prefixValues(text)))
}))
assert.equal(rows, expectedRows, 'row count must match independent streaming reference')
assert.deepEqual(actual, expected, 'safe-column values must match without exposing them')
console.log(JSON.stringify({ firstSheetRows: rows, checkedRows: [...actual.keys()], safeColumns: 'A:C', allHashesMatch: true,
  sourcePreserved: true, digest: digest([...actual.entries()]) }))
