import assert from 'node:assert/strict'
import test from 'node:test'
import { Readable } from 'node:stream'
import ExcelJS from 'exceljs'
import { readWorkbookProgress } from '../src/workbook-progress.js'

const disclosure = { classified: true as const, basisScopes: [], disclosureSources: [] }
const makeProgress = async (rows: unknown[][]) => {
  const workbook = new ExcelJS.Workbook()
  workbook.addWorksheet('Progress').addRows([
    ['Source row', 'sharpgrid_id', 'Research status', 'CRM record URL', 'Research dossier URL'], ...rows,
  ])
  return Readable.from(Buffer.from(await workbook.xlsx.writeBuffer()))
}

test('the sparse native ledger retains original row identities, status and links with bounded selected reads', async () => {
  const stream = await makeProgress([[103, 'CZ_103', 'Completed', 'https://crm.example.test/103', 'https://docs.example.test/103'],
    [5, 'CZ_5', 'Researching', '', '']])
  const rows = await readWorkbookProgress(stream, disclosure, { first: 100, last: 124 })
  assert.deepEqual([...rows.keys()], [103])
  assert.equal(rows.get(103)?.sourceKey, 'CZ_103')
  assert.equal(rows.get(103)?.status, 'Completed')
  assert.equal(rows.get(103)?.fields['Research dossier URL'], 'https://docs.example.test/103')
  assert.equal(stream.destroyed, true)
})

test('ambiguous or malformed progress never silently ticks a source row', async () => {
  for (const rows of [
    [[2, 'CZ_2', 'Completed'], [2, 'CZ_2', 'Researching']],
    [[1, 'header', 'Completed']], [[2, 'CZ_2', 'invented status']],
  ]) {
    const stream = await makeProgress(rows)
    await assert.rejects(readWorkbookProgress(stream, disclosure))
    assert.equal(stream.destroyed, true)
  }
})

test('source keys fence progress from a different original row during annotated export', async t => {
  const { mkdtemp, rm } = await import('node:fs/promises')
  const { tmpdir } = await import('node:os')
  const { join } = await import('node:path')
  const { renderAnnotatedWorkbook } = await import('../src/annotated-workbook.js')
  const directory = await mkdtemp(join(tmpdir(), 'nessie-progress-key-'))
  t.after(() => rm(directory, { recursive: true, force: true }))
  const original = new ExcelJS.Workbook()
  original.addWorksheet('Outlets').addRows([['sharpgrid_id', 'name'], ['CZ_expected', 'Original business']])
  const stream = Readable.from(Buffer.from(await original.xlsx.writeBuffer()))
  const rows = (async function* () {
    yield { sourceRow: 2, sourceKey: 'CZ_wrong', status: 'Completed', fields: {}, disclosure }
  })()
  await assert.rejects(renderAnnotatedWorkbook(join(directory, 'refused.xlsx'), { columns: [], identity: 'test' }, rows,
    { source: { kind: 'document', pageId: '00000000-0000-4000-8000-000000000001',
      versionId: '00000000-0000-4000-8000-000000000001', format: 'xlsx', selection: { sheet: 'Outlets', headerRow: 1 } },
    stream, disclosure }, async () => undefined, disclosure), /does not match the original source row/)
  assert.equal(stream.destroyed, true)
})
