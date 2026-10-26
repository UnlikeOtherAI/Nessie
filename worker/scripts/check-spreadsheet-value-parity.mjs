import assert from 'node:assert/strict'
import { createReadStream } from 'node:fs'
import { createHash } from 'node:crypto'
import { execFile } from 'node:child_process'
import { promisify } from 'node:util'
import { fileURLToPath } from 'node:url'
import { readSpreadsheetSections } from '../src/documents/spreadsheet-sections.ts'
import { withDocumentFile } from '../src/documents/source.ts'

// Independent .NET XmlReader reference on Windows. No cell values enter the output.
if (process.platform !== 'win32') throw new Error('Run this reference comparison on the Windows verification host.')
const source = process.argv[2]
if (!source) throw new Error('Pass a local XLSX source path.')
const requested = new Set((process.argv[3] ?? '1,2,36790,73580').split(',').map(Number))
const digest = values => createHash('sha256')
  .update(values.map(value => `${Buffer.byteLength(value)}:${value}`).join('')).digest('hex')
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
const { stdout } = await promisify(execFile)('powershell.exe', [
  '-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-File', fileURLToPath(new URL('./spreadsheet-reference-values.ps1', import.meta.url)),
  '-Source', source, '-Rows', [...requested].join(','),
], { maxBuffer: 64 * 1024 })
const reference = JSON.parse(stdout.trim())
const expected = new Map(Object.entries(reference.hashes).map(([row, hash]) => [Number(row), hash]))
const expectedRows = reference.rows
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
  sourcePreserved: true, digest: digest([...actual.entries()].map(entry => JSON.stringify(entry))) }))
