import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import test from 'node:test'

import {
  SPREADSHEET_EDIT_ERROR_CODES,
  SPREADSHEET_ERROR_CODES,
  type SpreadsheetEditOperation,
  type SpreadsheetEditView,
} from '@nessie/schemas'
import { canonicalWorkbook } from '@nessie/spreadsheet'

import {
  SpreadsheetServiceError,
  bootstrapSpreadsheet,
  createSpreadsheetPage,
  editSpreadsheet,
  loadWorkbook,
  readSpreadsheetLayout,
  readSpreadsheetWindow,
  stepSpreadsheetHistory,
} from '../src/spreadsheet/index.js'
import {
  attributionFor,
  createTestService,
  dbAvailable,
  seedSpreadsheetFixture,
  type SpreadsheetSeed,
  type TestService,
} from './spreadsheet-support.ts'

const dbTest = dbAvailable ? test : test.skip

type Rig = {
  seed: SpreadsheetSeed
  service: TestService
  pageId: string
  edit: (operations: SpreadsheetEditOperation[], options?: {
    baseSeq?: number
    who?: string
    clientOpId?: string
    ownOpIds?: string[]
    view?: SpreadsheetEditView
  }) => ReturnType<typeof editSpreadsheet>
  step: (direction: 'undo' | 'redo', who?: string, clientOpId?: string) => ReturnType<typeof stepSpreadsheetHistory>
  text: (a1Row: number, column: number, sheet?: number) => Promise<string>
}

const withRig = async (label: string, body: (rig: Rig) => Promise<void>): Promise<void> => {
  const seed = await seedSpreadsheetFixture(label)
  const service = createTestService(seed)
  try {
    const page = await createSpreadsheetPage(service, {
      organizationId: seed.organizationId,
      spaceId: seed.spaceId,
      projectId: seed.projectId,
      title: 'Numbers',
      authorId: seed.userId,
      authorType: 'user',
      createdBy: seed.userId,
    })
    const ref = { organizationId: seed.organizationId, pageId: page.id }
    const actorFor = (id: string, clientOpId: string) => ({
      actor: { type: 'user' as const, id, displayName: 'Tester' },
      attribution: attributionFor(seed),
      clientOpId,
    })
    const head = async (): Promise<number> => {
      const row = await seed.prisma.spreadsheetHead.findUniqueOrThrow({ where: { pageId: page.id } })
      return Number(row.headSeq)
    }
    await body({
      seed,
      service,
      pageId: page.id,
      edit: async (operations, options = {}) =>
        editSpreadsheet(service, actorFor(options.who ?? seed.userId, options.clientOpId ?? randomUUID()), {
          ...ref,
          baseSeq: options.baseSeq ?? (await head()),
          ownOpIds: options.ownOpIds ?? [],
          operations,
          view: options.view,
        }),
      step: (direction, who, clientOpId) =>
        stepSpreadsheetHistory(service, actorFor(who ?? seed.userId, clientOpId ?? randomUUID()), {
          ...ref,
          direction,
          view: undefined,
        }),
      text: async (row, column, sheet = 0) => {
        const window = await readSpreadsheetWindow(service, {
          ...ref, sheet, range: { r0: row, c0: column, r1: row, c1: column },
        })
        return window.cells[0]?.value ?? ''
      },
    })
  } finally {
    await seed.teardown()
  }
}

const put = (row: number, column: number, value: string): SpreadsheetEditOperation =>
  ({ kind: 'setCells', sheet: 0, row, column, values: [[value]] })

const refusedWith = (code: string) => (error: unknown): boolean =>
  error instanceof SpreadsheetServiceError && error.code === code

dbTest('a typed value answers with every cell on screen it changed', async () => {
  await withRig('sheet-edit-value', async (rig) => {
    const view = { sheet: 0, range: { r0: 1, c0: 1, r1: 20, c1: 10 } }
    await rig.edit([put(1, 1, '2'), put(1, 2, '=A1*10')])
    const outcome = await rig.edit([put(1, 1, '3')], { view })
    assert.deepEqual(
      outcome.changed?.cells.map((cell) => [cell.row, cell.column, cell.value]),
      [[1, 1, '3'], [1, 2, '30']],
    )
    assert.equal(outcome.changed?.cells[1]?.content, '=A1*10')
    assert.equal(outcome.layoutChanged, false)
    assert.equal(outcome.canUndo, true)
  })
})

dbTest('a browser that applies the batches ends up with the same workbook', async () => {
  await withRig('sheet-edit-replica', async (rig) => {
    const viewer = { canWrite: true, actor: { type: 'user' as const, id: rig.seed.userId, displayName: null } }
    const opened = await bootstrapSpreadsheet(rig.service, {
      organizationId: rig.seed.organizationId, pageId: rig.pageId, viewer,
    })
    await rig.edit([put(1, 1, 'Name'), put(2, 1, 'b'), put(3, 1, 'a')])
    await rig.edit([{ kind: 'style', sheet: 0, range: { r0: 1, c0: 1, r1: 1, c1: 1 }, style: {
      bold: true, background: '#FFEE00', borders: { edges: 'outer', style: 'thin', color: '#000000' }, fontSize: 20,
    } }])
    await rig.edit([{ kind: 'insertLines', sheet: 0, axis: 'rows', start: 2, count: 1 }])
    await rig.step('undo')
    await rig.edit([{ kind: 'duplicateSheet', sheet: 0 }])
    await rig.edit([{ kind: 'setSheetColor', sheet: 1, color: '#FF0000' }])

    const after = await bootstrapSpreadsheet(rig.service, {
      organizationId: rig.seed.organizationId, pageId: rig.pageId, viewer,
    })
    const browser = loadWorkbook(Buffer.from(opened.snapshot.bytes, 'base64'))
    browser.model.pauseEvaluation()
    for (const batch of after.batches) browser.model.applyExternalDiffs(Buffer.from(batch.diffs as string, 'base64'))
    browser.model.resumeEvaluation()
    browser.model.evaluate()

    const cold = createTestService(rig.seed)
    const server = await import('../src/spreadsheet/agent-reads.js').then(({ withSpreadsheetAtHead }) =>
      withSpreadsheetAtHead(cold, { organizationId: rig.seed.organizationId, pageId: rig.pageId },
        (workbook) => canonicalWorkbook(workbook.model)))
    assert.equal(canonicalWorkbook(browser.model), server)
  })
})

dbTest('undo and redo walk this person`s own changes, through a new process', async () => {
  await withRig('sheet-edit-undo', async (rig) => {
    await rig.edit([put(1, 1, 'one')])
    await rig.edit([put(1, 1, 'two'), put(2, 1, 'three')])
    // Another person's cell is not theirs to take back.
    await rig.edit([put(5, 5, 'other')], { who: rig.seed.otherUserId })

    const undone = await rig.step('undo')
    assert.deepEqual([undone.canUndo, undone.canRedo], [true, true])
    assert.equal(await rig.text(1, 1), 'one')
    assert.equal(await rig.text(2, 1), '')
    assert.equal(await rig.text(5, 5), 'other')

    rig.service.cache.evict(rig.pageId)
    await rig.step('undo')
    assert.equal(await rig.text(1, 1), '')
    await assert.rejects(rig.step('undo'), refusedWith(SPREADSHEET_EDIT_ERROR_CODES.nothingToUndo))

    await rig.step('redo')
    await rig.step('redo')
    assert.equal(await rig.text(1, 1), 'two')
    assert.equal(await rig.text(2, 1), 'three')
  })
})

dbTest('undo brings back a deleted sheet and deleted rows', async () => {
  await withRig('sheet-edit-undo-structure', async (rig) => {
    await rig.edit([put(1, 1, 'keep'), put(2, 1, '=A1')])
    await rig.edit([{ kind: 'deleteLines', sheet: 0, axis: 'rows', start: 1, count: 1 }])
    assert.equal(await rig.text(1, 1), '#REF!')
    await rig.step('undo')
    assert.equal(await rig.text(2, 1), 'keep')
    await rig.step('redo')
    assert.equal(await rig.text(1, 1), '#REF!')
    await rig.step('undo')
    assert.equal(await rig.text(2, 1), 'keep')

    await rig.edit([{ kind: 'addSheet', name: 'Second' }])
    await rig.edit([{ kind: 'deleteSheet', sheet: 0 }])
    await rig.step('undo')
    assert.equal(await rig.text(1, 1), 'keep')
  })
})

dbTest('undo is refused once somebody moved the rows', async () => {
  await withRig('sheet-edit-undo-blocked', async (rig) => {
    await rig.edit([put(3, 1, 'mine')])
    await rig.edit([{ kind: 'insertLines', sheet: 0, axis: 'rows', start: 1, count: 1 }], { who: rig.seed.otherUserId })
    await assert.rejects(rig.step('undo'), refusedWith(SPREADSHEET_EDIT_ERROR_CODES.undoBlocked))
    assert.equal(await rig.text(4, 1), 'mine')
  })
})

dbTest('a retried change and a retried undo apply once', async () => {
  await withRig('sheet-edit-replay', async (rig) => {
    const clientOpId = randomUUID()
    const first = await rig.edit([put(1, 1, 'x')], { clientOpId })
    const again = await rig.edit([put(1, 1, 'x')], { clientOpId })
    assert.equal(again.replayed, true)
    assert.equal(again.seq, first.seq)

    const undoId = randomUUID()
    await rig.step('undo', undefined, undoId)
    const replay = await rig.step('undo', undefined, undoId)
    assert.equal(replay.replayed, true)
    assert.equal(await rig.text(1, 1), '')
  })
})

dbTest('a change made on an older view follows its row, or is refused', async () => {
  await withRig('sheet-edit-stale', async (rig) => {
    const first = await rig.edit([put(5, 1, 'five'), put(6, 1, 'six')])
    const seen = first.headSeq
    await rig.edit([{ kind: 'insertLines', sheet: 0, axis: 'rows', start: 2, count: 2 }], { who: rig.seed.otherUserId })
    await rig.edit([put(5, 1, 'edited')], { baseSeq: seen })
    assert.equal(await rig.text(7, 1), 'edited')

    const now = (await rig.edit([put(20, 1, 'later')])).headSeq
    await rig.edit([{ kind: 'deleteLines', sheet: 0, axis: 'rows', start: 7, count: 1 }], { who: rig.seed.otherUserId })
    await assert.rejects(
      rig.edit([put(7, 1, 'gone')], { baseSeq: now }),
      refusedWith(SPREADSHEET_ERROR_CODES.structuralConflict),
    )
  })
})

dbTest('a person`s own waiting insert is not shifted over twice', async () => {
  await withRig('sheet-edit-own', async (rig) => {
    const seen = (await rig.edit([put(1, 1, 'a')])).headSeq
    const insertId = randomUUID()
    await rig.edit([{ kind: 'insertLines', sheet: 0, axis: 'rows', start: 1, count: 1 }], { baseSeq: seen, clientOpId: insertId })
    // Typed offline into row 5 of the grid that already showed the new row.
    await rig.edit([put(5, 1, 'five')], { baseSeq: seen, ownOpIds: [insertId] })
    assert.equal(await rig.text(5, 1), 'five')
  })
})

dbTest('copy shifts formulas and cut empties the source', async () => {
  await withRig('sheet-edit-copy', async (rig) => {
    await rig.edit([put(1, 1, '2'), put(1, 2, '=A1*2'), put(2, 1, '5')])
    const cell = { r0: 1, c0: 2, r1: 1, c1: 2 }
    await rig.edit([{ kind: 'copy', sheet: 0, range: cell, toSheet: 0, toRow: 2, toColumn: 2, cut: false }])
    assert.equal(await rig.text(2, 2), '10')
    await rig.edit([{ kind: 'copy', sheet: 0, range: cell, toSheet: 0, toRow: 9, toColumn: 9, cut: true }])
    assert.equal(await rig.text(1, 2), '')
    await rig.step('undo')
    assert.equal(await rig.text(1, 2), '4')
  })
})

dbTest('the layout lists sheets, frozen lines and only the sizes that differ', async () => {
  await withRig('sheet-edit-layout', async (rig) => {
    await rig.edit([put(30, 4, 'far')])
    await rig.edit([
      { kind: 'resize', sheet: 0, axis: 'columns', start: 2, count: 2, size: 200 },
      { kind: 'setHidden', sheet: 0, axis: 'rows', start: 5, count: 1, hidden: true },
      { kind: 'freeze', sheet: 0, axis: 'rows', count: 1 },
      { kind: 'freeze', sheet: 0, axis: 'columns', count: 2 },
    ])
    await rig.edit([{ kind: 'setSheetColor', sheet: 0, color: '#00AA00' }])
    const layout = await readSpreadsheetLayout(rig.service, {
      organizationId: rig.seed.organizationId, pageId: rig.pageId, canWrite: true, actorId: rig.seed.userId,
    })
    assert.deepEqual(layout.extent, { rows: 30, columns: 4 })
    assert.deepEqual(layout.frozen, { rows: 1, columns: 2 })
    assert.deepEqual(layout.columnSizes, [{ start: 2, end: 3, size: 200 }])
    assert.deepEqual(layout.rowSizes, [{ start: 5, end: 5, size: 0 }])
    assert.equal(layout.sheets[0]?.color, '#00AA00')
    assert.equal(layout.canUndo, true)
  })
})

dbTest('a name already used, and the last sheet, each have a code to say', async () => {
  await withRig('sheet-edit-names', async (rig) => {
    await assert.rejects(rig.edit([{ kind: 'deleteSheet', sheet: 0 }]), refusedWith(SPREADSHEET_EDIT_ERROR_CODES.lastSheet))
    await rig.edit([{ kind: 'addSheet', name: 'Plan' }])
    await assert.rejects(
      rig.edit([{ kind: 'renameSheet', sheet: 0, name: 'plan' }]),
      refusedWith(SPREADSHEET_EDIT_ERROR_CODES.sheetNameTaken),
    )
    await assert.rejects(
      rig.edit([{ kind: 'style', sheet: 0, range: { r0: 1, c0: 1, r1: 1, c1: 1 }, style: { numberFormat: '£0.00' } }]),
      refusedWith(SPREADSHEET_EDIT_ERROR_CODES.numberFormatRefused),
    )
  })
})
