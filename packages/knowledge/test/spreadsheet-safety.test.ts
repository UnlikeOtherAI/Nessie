import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { Readable } from 'node:stream'
import test from 'node:test'
import { SPREADSHEET_LIMITS } from '@nessie/schemas'
import type { SpreadsheetEngineModel } from '@nessie/spreadsheet'
import { createEmptyWorkbook } from '../src/spreadsheet/engine.js'
import { findInWorkbookBounded, replaceInWorkbookBounded } from '../src/spreadsheet/isolated-find.js'
import { readSpreadsheetImportBytes } from '../src/spreadsheet/import-bytes.js'
import { commitSpreadsheetBatch } from '../src/spreadsheet/commit.js'
import { createSpreadsheetPage } from '../src/spreadsheet/create.js'
import { readSpreadsheetRange } from '../src/spreadsheet/reads.js'
import { createTestService, seedSpreadsheetFixture, userActor, dbAvailable } from './spreadsheet-support.ts'

test('adversarial regex is terminated without blocking the request thread or changing the workbook', async () => {
  const workbook = createEmptyWorkbook()
  const text = `${'a'.repeat(80)}!`
  workbook.model.setUserInput(0, 1, 1, text)
  let ticks = 0
  const timer = setInterval(() => { ticks++ }, 20)
  try {
    for (const query of ['^(a|aa)+$', '^(a|a?)+$']) {
      await assert.rejects(replaceInWorkbookBounded(workbook.model, { query, regex: true, replacement: 'bad' }),
        /execution limit/)
      assert.equal(workbook.model.cellContent(0, 1, 1), text)
    }
    assert.ok(ticks >= 5, 'unrelated timers keep running during regex evaluation')
  } finally { clearInterval(timer) }
})

test('bounded regex preserves Unicode captures and legitimate replacement', async () => {
  const workbook = createEmptyWorkbook()
  workbook.model.setUserInput(0, 1, 1, 'Žlutý kůň 42')
  const found = await findInWorkbookBounded(workbook.model, { query: '(kůň) (\\d+)', regex: true })
  assert.equal(found.matches.length, 1)
  const replaced = await replaceInWorkbookBounded(workbook.model,
    { query: '(kůň) (\\d+)', regex: true, replacement: '$2 $1' })
  assert.equal(replaced.replaced.length, 1)
  assert.equal(workbook.model.cellContent(0, 1, 1), 'Žlutý 42 kůň')
})

test('conversion stops reading at its cap even when metadata understates the size', async () => {
  let produced = 0
  const stream = Readable.from((async function* () {
    for (let index = 0; index < 1000; index++) { produced++; yield Buffer.alloc(1024 * 1024, 65) }
  })())
  await assert.rejects(readSpreadsheetImportBytes(stream, 1n), /too large/)
  assert.ok(produced <= SPREADSHEET_LIMITS.maxCsvImportBytes / (1024 * 1024) + 3)
  assert.equal(stream.destroyed, true)
  const unread = Readable.from([Buffer.from('small')])
  await assert.rejects(readSpreadsheetImportBytes(unread, 5n * 1024n ** 3n), /too large/)
  assert.equal(unread.destroyed, true)
})

const dbTest = dbAvailable ? test : test.skip
dbTest('audit failure after a cell or structural mutation leaves warm and cold readers at the committed head', async () => {
  const seed = await seedSpreadsheetFixture('spreadsheet-rollback')
  const service = createTestService(seed)
  try {
    for (const structural of [false, true]) {
      const page = await createSpreadsheetPage(service, { organizationId: seed.organizationId,
        spaceId: seed.spaceId, projectId: seed.projectId, title: 'Rollback', authorId: seed.userId,
        authorType: 'user', createdBy: seed.userId })
      const read = (reader = service) => readSpreadsheetRange(reader, { organizationId: seed.organizationId,
        pageId: page.id, sheet: 0, range: { r0: 1, c0: 1, r1: 2, c1: 1 }, withContent: true })
      const before = await read()
      const input = { organizationId: seed.organizationId, pageId: page.id, clientOpId: randomUUID(),
        actor: userActor(seed), source: { kind: 'server' as const, mutate: (model: SpreadsheetEngineModel) => {
          if (structural) model.insertRows(0, 1, 1)
          model.setUserInput(0, 1, 1, 'uncommitted')
          return { structuralKind: structural ? 'insertRows' as const : null,
            sheetIndexes: [0], cellCount: 1, touched: [] }
        } } }
      service.writeAudit = async () => { throw new Error('injected audit rollback') }
      await assert.rejects(commitSpreadsheetBatch(service, input, {
        structuralKind: null, sheetIndexes: [0], cellCount: 1, touched: [],
      }), /audit rollback/)
      assert.deepEqual(await read(), before)
      assert.deepEqual(await read(createTestService(seed)), before)
      assert.equal(await seed.prisma.spreadsheetOpBatch.count({ where: { pageId: page.id } }), 0)
      service.writeAudit = undefined
      const retried = await commitSpreadsheetBatch(service, input, {
        structuralKind: null, sheetIndexes: [0], cellCount: 1, touched: [],
      })
      assert.equal(retried.headSeq, 1)
    }
  } finally { await seed.teardown() }
})
