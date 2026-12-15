import assert from 'node:assert/strict'
import test from 'node:test'
import { createReadStream } from 'node:fs'
import { createHash } from 'node:crypto'
import { mkdtemp, readFile, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import ExcelJS from 'exceljs'
import { renderAnnotatedTaskSetWorkbook } from '../src/task-set-annotated-workbook.js'
import type { TaskSetArtifactRow } from '../src/task-set-output-render.js'

const ID = '00000000-0000-4000-8000-000000000001'
const disclosure = { classified: true as const, basisScopes: [{ scopeType: 'user', scopeId: ID }], disclosureSources: [] }

test('annotated output retains all source rows and columns while inference input omits private columns', async t => {
  const directory = await mkdtemp(join(tmpdir(), 'nessie-task-annotated-'))
  t.after(() => rm(directory, { recursive: true, force: true }))
  const inputPath = join(directory, 'original.xlsx')
  const original = new ExcelJS.Workbook()
  original.addWorksheet('Documentation').addRow(['Original metadata remains in the unchanged input file'])
  const sourceSheet = original.addWorksheet('Outlets')
  const headers = Array.from({ length: 147 }, (_, index) => `column_${index + 1}`)
  sourceSheet.addRow(headers)
  for (let number = 2; number <= 5; number++) {
    sourceSheet.addRow(Array.from({ length: 147 }, (_, index) =>
      index === 86 ? `private-original-${number}` : `row-${number}-column-${index + 1}`))
  }
  await original.xlsx.writeFile(inputPath)
  const digest = createHash('sha256').update(await readFile(inputPath)).digest('hex')
  const source = { kind: 'document' as const, pageId: ID, versionId: ID, format: 'xlsx' as const,
    selection: { sheet: 'Outlets', headerRow: 1, firstRow: 3, lastRow: 3, fields: { company: 1 } } }
  async function* results(): AsyncGenerator<TaskSetArtifactRow> {
    yield { id: ID, sequence: 1, sourceLocator: 'Outlets!3;key="public-id"', status: 'completed',
      input: { company: 'row-3-column-1' }, result: '{"summary":"=literal result"}', disclosure }
  }
  const outputPath = join(directory, 'annotated.xlsx')
  let checks = 0
  const rendered = await renderAnnotatedTaskSetWorkbook(outputPath,
    { kind: 'spreadsheet', spaceId: ID, appendToSource: true, fields: { Summary: 'summary' } },
    results(), { source, stream: createReadStream(inputPath), disclosure }, async () => { checks++ }, disclosure)
  assert.equal(rendered.count, 1)
  assert.ok(checks > 0)
  assert.deepEqual(rendered.disclosure, disclosure)
  const workbook = new ExcelJS.Workbook()
  await workbook.xlsx.readFile(outputPath)
  const sheet = workbook.getWorksheet('Outlets')!
  assert.equal(sheet.rowCount, 5)
  assert.equal(sheet.columnCount, 149)
  for (let row = 1; row <= 5; row++) for (let column = 1; column <= 147; column++) {
    assert.equal(sheet.getCell(row, column).value, sourceSheet.getCell(row, column).value)
  }
  assert.equal(sheet.getCell(1, 148).value, 'Research status')
  assert.equal(sheet.getCell(2, 148).value, 'Not started')
  assert.equal(sheet.getCell(3, 148).value, 'Completed')
  assert.equal(sheet.getCell(4, 148).value, 'Not started')
  assert.equal(sheet.getCell(5, 148).value, 'Not started')
  assert.equal(sheet.getCell(3, 149).value, '=literal result')
  assert.equal(sheet.getCell(3, 149).type, ExcelJS.ValueType.String)
  assert.equal(createHash('sha256').update(await readFile(inputPath)).digest('hex'), digest)
  assert.equal(workbook.worksheets.length, 1, 'the new artifact copies the chosen worksheet values, not workbook formatting')
  const deniedStream = createReadStream(inputPath)
  await assert.rejects(renderAnnotatedTaskSetWorkbook(join(directory, 'denied.xlsx'),
    { kind: 'spreadsheet', spaceId: ID, appendToSource: true, fields: {} }, results(),
    { source, stream: deniedStream, disclosure }, async () => { throw new Error('authority revoked') }, disclosure),
  /authority revoked/)
  assert.equal(deniedStream.destroyed, true)
})
