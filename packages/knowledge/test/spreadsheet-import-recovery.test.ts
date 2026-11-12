import assert from 'node:assert/strict'
import test from 'node:test'
import { stageSpreadsheetImport, completeSpreadsheetImport, workbookFromUpload } from '../src/spreadsheet/import.js'
import { spreadsheetClientOpId } from '../src/spreadsheet/agent-tools.js'
import { engineVersion } from '../src/spreadsheet/engine.js'
import { readSpreadsheetRange } from '../src/spreadsheet/reads.js'
import { attributionFor, createTestService, dbAvailable, seedSpreadsheetFixture, userActor } from './spreadsheet-support.ts'

const dbTest = dbAvailable ? test : test.skip

dbTest('an interrupted import from the previous writer completes its saved version without replaying the marker', async () => {
  const seed = await seedSpreadsheetFixture('legacy-import-recovery')
  const service = createTestService(seed)
  try {
    const bytes = Buffer.from('Name,Value\nA,10\n')
    const staged = await stageSpreadsheetImport(service, { organizationId: seed.organizationId,
      spaceId: seed.spaceId, projectId: seed.projectId, title: 'Upload', filename: 'values.csv', bytes,
      actor: userActor(seed), attribution: attributionFor(seed), createdBy: seed.userId })
    const { workbook } = workbookFromUpload('values.csv', bytes)
    await seed.prisma.$transaction(async tx => {
      await tx.spreadsheetOpBatch.create({ data: {
        pageId: staged.page.id, organizationId: seed.organizationId, seq: 1n, baseSeq: 0n,
        clientOpId: spreadsheetClientOpId(`import:${staged.attachmentId}`), actorId: seed.userId, actorType: 'user',
        engineVersion: engineVersion(), diffs: Buffer.alloc(0), structuralKind: 'restore', sheetIndexes: [], cellCount: 0,
        summary: { structuralKind: 'restore', sheetIndexes: [], cellCount: 0, touched: [] },
      } })
      await tx.spreadsheetHead.update({ where: { pageId: staged.page.id }, data: {
        headSeq: 1n, hotSnapshotSeq: 1n, hotSnapshot: Buffer.from(workbook.model.toBytes()),
      } })
    })
    const input = { organizationId: seed.organizationId, pageId: staged.page.id, attachmentId: staged.attachmentId,
      filename: 'values.csv', actor: userActor(seed), attribution: attributionFor(seed) }
    const completed = await completeSpreadsheetImport(service, input)
    const replay = await completeSpreadsheetImport(createTestService(seed), input)
    assert.equal(replay.versionId, completed.versionId)
    assert.equal(await seed.prisma.spreadsheetOpBatch.count({ where: { pageId: staged.page.id } }), 1)
    const head = await seed.prisma.spreadsheetHead.findUniqueOrThrow({ where: { pageId: staged.page.id } })
    assert.equal(head.headSeq, 1n)
    assert.equal(head.snapshotVersionId, completed.versionId)
  } finally { await seed.teardown() }
})

dbTest('import staging rolls its parse intent back with the page, head, receipt and upload', async () => {
  const seed = await seedSpreadsheetFixture('import-stage-rollback')
  const service = createTestService(seed)
  const input = { organizationId: seed.organizationId, spaceId: seed.spaceId, projectId: seed.projectId,
    title: 'Upload', filename: 'values.csv', bytes: Buffer.from('Name,Value\nA,10\n'),
    actor: userActor(seed), attribution: attributionFor(seed), createdBy: seed.userId }
  try {
    const failing = { ...service, fileService: { ...service.fileService,
      store: (upload: Parameters<typeof service.fileService.store>[0]) => seed.files.store({ ...upload,
        onStored: async (tx, attachment, written) => {
          await upload.onStored?.(tx, attachment, written)
          throw new Error('lost transaction before commit')
        },
      }),
    } }
    await assert.rejects(stageSpreadsheetImport(failing, input), /lost transaction/)
    assert.equal(await seed.prisma.knowledgePage.count({ where: { organizationId: seed.organizationId } }), 0)
    assert.equal(await seed.prisma.spreadsheetHead.count({ where: { organizationId: seed.organizationId } }), 0)
    assert.equal(await seed.prisma.knowledgePageCreationReceipt.count({
      where: { organizationId: seed.organizationId },
    }), 0)
    assert.equal(await seed.prisma.attachment.count({ where: { organizationId: seed.organizationId } }), 0)
    const jobs = await seed.prisma.$queryRaw<Array<{ count: bigint }>>`SELECT count(*) FROM queue_jobs
      WHERE topic = 'spreadsheet.import' AND payload->>'organizationId' = ${seed.organizationId}`
    assert.equal(jobs[0]?.count, 0n)
    const [first, second] = await Promise.all([
      stageSpreadsheetImport(service, input), stageSpreadsheetImport(service, input),
    ])
    assert.equal(first.page.id, second.page.id)
    assert.equal(first.attachmentId, second.attachmentId)
  } finally { await seed.teardown() }
})

dbTest('import snapshot failure leaves the staged head intact; lost completion acknowledgements replay one saved version', async () => {
  const seed = await seedSpreadsheetFixture('import-complete-rollback')
  const service = createTestService(seed)
  try {
    const staged = await stageSpreadsheetImport(service, { organizationId: seed.organizationId,
      spaceId: seed.spaceId, projectId: seed.projectId, title: 'Upload', filename: 'values.csv',
      bytes: Buffer.from('Name,Value\nA,10\n'), actor: userActor(seed), attribution: attributionFor(seed), createdBy: seed.userId })
    const input = { organizationId: seed.organizationId, pageId: staged.page.id, attachmentId: staged.attachmentId,
      filename: 'values.csv', actor: userActor(seed), attribution: attributionFor(seed) }
    const writer = service.addSpreadsheetVersionInTransaction!
    const failing = { ...service, addSpreadsheetVersionInTransaction: async (...args: Parameters<typeof writer>) => {
      await writer(...args)
      throw new Error('snapshot transaction interrupted')
    } }
    await assert.rejects(completeSpreadsheetImport(failing, input), /snapshot transaction/)
    const head = await seed.prisma.spreadsheetHead.findUniqueOrThrow({ where: { pageId: staged.page.id } })
    assert.equal(head.headSeq, 0n)
    assert.equal(head.snapshotVersionId, null)
    assert.equal(await seed.prisma.spreadsheetOpBatch.count({ where: { pageId: staged.page.id } }), 0)
    assert.equal(await seed.prisma.knowledgePageVersion.count({ where: { pageId: staged.page.id } }), 1)
    assert.equal(await seed.prisma.attachment.count({ where: { organizationId: seed.organizationId } }), 1)
    await assert.rejects(completeSpreadsheetImport({ ...service, publish: async () => {
      throw new Error('completion acknowledgement lost')
    } }, input), /acknowledgement lost/)
    const first = await completeSpreadsheetImport(service, input)
    const second = await completeSpreadsheetImport(createTestService(seed), input)
    assert.equal(first.versionId, second.versionId)
    assert.equal(await seed.prisma.spreadsheetOpBatch.count({ where: { pageId: staged.page.id } }), 1)
    assert.equal(await seed.prisma.knowledgePageVersion.count({ where: { pageId: staged.page.id } }), 2)
    assert.equal(await seed.prisma.attachment.count({ where: { organizationId: seed.organizationId } }), 3)
    const read = await readSpreadsheetRange(createTestService(seed), { organizationId: seed.organizationId,
      pageId: staged.page.id, sheet: 0, range: { r0: 2, c0: 2, r1: 2, c1: 2 } })
    assert.equal(read.rows[0]?.[0]?.value, '10')
  } finally { await seed.teardown() }
})
