import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { createReadStream } from 'node:fs'
import { stat } from 'node:fs/promises'
import { resolve } from 'node:path'
import type ExcelJS from 'exceljs'
import { readWorkbookPreview } from '../src/workbook-preview.js'
import { renderAnnotatedWorkbook } from '../src/annotated-workbook.js'
import { readTaskSetExcelRows } from '../src/task-set-xlsx.js'

// Opt-in real-file proof. Never log cells, links, names or source contents.
const path = process.env.NESSIE_WORKBOOK_CHECK_INPUT
const output = process.env.NESSIE_WORKBOOK_CHECK_OUTPUT
const sheet = process.env.NESSIE_WORKBOOK_CHECK_SHEET
if (!path || !output || !sheet) throw new Error('Set the workbook check input, output and worksheet environment variables.')
if (resolve(path) === resolve(output)) throw new Error('The verification output must not overwrite the original.')
const started = Date.now()
const fileHash = async (filename: string) => {
  const hash = createHash('sha256')
  for await (const chunk of createReadStream(filename)) hash.update(chunk)
  return hash.digest('hex')
}
const originalHash = await fileHash(path)
const first = await readWorkbookPreview(createReadStream(path), { sheet, firstRow: 1, limit: 2 })
const info = first.sheets.find(candidate => candidate.name === sheet)
assert.ok(info?.columns && info.rows, 'the measured original needs declared worksheet dimensions')
const end = await readWorkbookPreview(createReadStream(path), { sheet, firstRow: info.rows, limit: 1 })
assert.equal(end.rows[0]?.number, info.rows)
const sourceValue = (cell: ExcelJS.Cell): string | number | boolean => {
  const value = cell.value
  if (value === null || value === undefined) return ''
  if (value instanceof Date) return value.toISOString()
  if (typeof value === 'string' || typeof value === 'number' || typeof value === 'boolean') return value
  throw new Error('This source needs an explicit comparison for a non-scalar cell type.')
}
const valueHash = async (filename: string) => {
  const hash = createHash('sha256')
  let count = 0
  for await (const row of readTaskSetExcelRows(filename, sheet)) {
    hash.update(JSON.stringify([row.number,
      Array.from({ length: info.columns! }, (_, index) => sourceValue(row.getCell(index + 1)))]))
    count++
  }
  return { count, hash: hash.digest('hex') }
}
const before = await valueHash(path)
const disclosure = { classified: true as const, basisScopes: [], disclosureSources: [] }
await renderAnnotatedWorkbook(output, { columns: ['QA note'], identity: 'local-verification-only' },
  (async function* () {
    yield { sourceRow: 3, status: 'Verification only', fields: { 'QA note': 'Not production research' }, disclosure }
  })(), { source: { kind: 'document', pageId: '00000000-0000-4000-8000-000000000001',
    versionId: '00000000-0000-4000-8000-000000000001', format: 'xlsx', selection: { sheet, headerRow: 1 } },
  stream: createReadStream(path), disclosure }, async () => undefined, disclosure)
const after = await valueHash(output)
assert.equal(after.count, before.count, 'the annotated copy retains every original row')
assert.equal(after.hash, before.hash, 'the annotated copy retains every original value and column order')
assert.equal(await fileHash(path), originalHash, 'the original bytes stay unchanged')
console.log(JSON.stringify({ rowsIncludingHeader: before.count, columns: info.columns,
  sourceBytes: (await stat(path)).size, outputBytes: (await stat(output)).size,
  valuesAndOrderPreserved: true, originalBytesUnchanged: true, lastRowReached: end.rows[0]?.number,
  elapsedMs: Date.now() - started, maxRssKiB: process.resourceUsage().maxRSS }))
