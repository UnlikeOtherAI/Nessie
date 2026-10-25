import assert from 'node:assert/strict'
import test, { type TestContext } from 'node:test'
import { createReadStream } from 'node:fs'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { Readable } from 'node:stream'
import ExcelJS from 'exceljs'
import { readWorkbookPreview } from '../src/workbook-preview.js'

const makeWorkbook = async (t: TestContext) => {
  const directory = await mkdtemp(join(tmpdir(), 'nessie-workbook-preview-'))
  t.after(() => rm(directory, { recursive: true, force: true }))
  const path = join(directory, 'source.xlsx')
  const workbook = new ExcelJS.Workbook()
  workbook.addWorksheet('First').addRow(['first sheet'])
  const sheet = workbook.addWorksheet('Outlets')
  sheet.addRow(['id', 'name', 'calculated', 'link'])
  sheet.addRow(['00123', 'Kavárna', { formula: '1+1', result: 2 }, {
    text: 'Business website', hyperlink: 'https://example.test/',
  }])
  sheet.getCell('A4').value = { formula: '2+2' }
  sheet.getCell('B4').value = { error: '#DIV/0!' }
  sheet.getCell('EQ4').value = 'last original column'
  workbook.addWorksheet('Empty')
  workbook.addWorksheet('Wide').getCell('TT1').value = 'outside preview columns'
  await workbook.xlsx.writeFile(path)
  return path
}

test('a paged original XLSX preview lists worksheets and retains original row/column positions', async t => {
  const path = await makeWorkbook(t)
  const first = await readWorkbookPreview(createReadStream(path), { firstRow: 1, limit: 25 })
  assert.equal(first.sheet, 'First')
  assert.deepEqual(first.sheets.map(sheet => sheet.name), ['First', 'Outlets', 'Empty', 'Wide'])
  const source = createReadStream(path)
  const page = await readWorkbookPreview(source, { sheet: 'Outlets', firstRow: 2, limit: 1 })
  assert.equal(source.destroyed, true)
  assert.equal(page.sheet, 'Outlets')
  assert.deepEqual(page.rows, [{ number: 2, cells: ['00123', 'Kavárna', '2', 'Business website'] }])
  assert.equal(page.hasMore, true)
  const end = await readWorkbookPreview(createReadStream(path), { sheet: 'Outlets', firstRow: 4, limit: 25 })
  assert.equal(end.rows[0]?.number, 4)
  assert.equal(end.rows[0]?.cells[0], '=2+2', 'an uncached formula is shown, never executed')
  assert.equal(end.rows[0]?.cells[1], '#DIV/0!')
  assert.equal(end.rows[0]?.cells[146], 'last original column')
  assert.equal(end.hasMore, false)
  const empty = await readWorkbookPreview(createReadStream(path), { sheet: 'Empty', firstRow: 1, limit: 25 })
  assert.deepEqual(empty.rows, [])
  assert.equal(empty.hasMore, false)
  await assert.rejects(readWorkbookPreview(createReadStream(path), { sheet: 'Wide', firstRow: 1, limit: 25 }),
    /too many columns/)
  await assert.rejects(readWorkbookPreview(createReadStream(path), { sheet: 'Missing', firstRow: 1, limit: 25 }),
    /Choose a worksheet/)
})

test('invalid originals fail without retaining their input stream', async () => {
  const input = Readable.from(Buffer.from('this is not a workbook'))
  await assert.rejects(readWorkbookPreview(input, { firstRow: 1, limit: 25 }), /not an XLSX/)
  assert.equal(input.destroyed, true)
})

test('Unicode and literal entities survive shared, inline and cached-formula string parsing', async t => {
  const directory = await mkdtemp(join(tmpdir(), 'nessie-workbook-unicode-'))
  t.after(() => rm(directory, { recursive: true, force: true }))
  const text = 'literal &amp; &lt; &gt; &quot; &apos; ' + '漢č🙂'.repeat(6_000)
  for (const useSharedStrings of [true, false]) {
    const path = join(directory, `${useSharedStrings}.xlsx`)
    const workbook = new ExcelJS.Workbook()
    workbook.addWorksheet('Unicode').addRow([text, text, { formula: '"literal &amp;"', result: 'literal &amp;' }])
    await workbook.xlsx.writeFile(path, { useSharedStrings })
    const preview = await readWorkbookPreview(createReadStream(path), { firstRow: 1, limit: 1 })
    assert.deepEqual(preview.rows[0]?.cells, [text, text, 'literal &amp;'])
  }
})
