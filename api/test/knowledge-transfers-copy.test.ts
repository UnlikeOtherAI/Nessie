import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { Readable } from 'node:stream'
import test from 'node:test'
import {
  applySpreadsheetBatch, createNativeKnowledgeProvider, createSpreadsheetPage,
  createSpreadsheetService, loadWorkbook,
} from '@nessie/knowledge'
import { attributionFromActorContext } from '@nessie/runtime'
import { buildTransferApp, contextFor, seedTransferWorld, teardownTransferWorld, transferAs } from './knowledge-transfers-support.js'

const dbTest = process.env.DATABASE_URL ? test : test.skip

dbTest('spreadsheet copy includes unsnapshotted edits, opens independently, and starts fresh history', async () => {
  const seed = await seedTransferWorld()
  const app = buildTransferApp(seed)
  try {
    const provider = createNativeKnowledgeProvider(seed.prisma)
    const service = createSpreadsheetService({ prisma: seed.prisma, fileService: seed.fileService,
      createPage: (input) => provider.createPage(input), addFileVersion: (input) => provider.addFileVersion(input) })
    const original = await createSpreadsheetPage(service, { organizationId: seed.organizationId,
      projectId: seed.projectId, spaceId: seed.personalSpaceId, title: 'Runway',
      authorId: seed.ownerId, authorType: 'user', createdBy: seed.ownerId })
    const edit = (text: string) => applySpreadsheetBatch(service, { organizationId: seed.organizationId,
      pageId: original.id, clientOpId: randomUUID(), actor: { type: 'user', id: seed.ownerId, displayName: 'Owner' },
      attribution: attributionFromActorContext(contextFor(seed, seed.ownerId, 'owner')),
      source: { kind: 'server', mutate: (model) => { model.setUserInput(0, 1, 1, text) } },
    }, { cellCount: 1, sheetIndexes: [0], structuralKind: null, touched: [] })
    await edit('Before copy')
    const response = await transferAs(app, 'owner', { operation: 'copy', pageIds: [original.id],
      target: { spaceId: seed.projectSpaceId, parentPageId: null }, acknowledged: true })
    assert.equal(response.statusCode, 200, response.body)
    const copiedId = response.json().data.pages[0].pageId as string
    const head = await seed.prisma.spreadsheetHead.findUniqueOrThrow({ where: { pageId: copiedId } })
    assert.equal(head.headSeq, 0n)
    assert.equal(await seed.prisma.spreadsheetOpBatch.count({ where: { pageId: copiedId } }), 0)
    const workbook = loadWorkbook(head.hotSnapshot)
    assert.equal(workbook.model.formattedValue(0, 1, 1), 'Before copy')
    const copied = await provider.getPage(seed.organizationId, copiedId)
    assert.ok(copied?.latestVersion?.attachmentId)
    assert.match(copied.latestVersion.body ?? '', /Before copy/)
    await edit('After copy')
    const unchanged = await seed.prisma.spreadsheetHead.findUniqueOrThrow({ where: { pageId: copiedId } })
    assert.deepEqual(unchanged.hotSnapshot, head.hotSnapshot)
    const moved = await transferAs(app, 'owner', { operation: 'move', pageIds: [original.id],
      target: { spaceId: seed.projectSpaceId, parentPageId: null }, acknowledged: true })
    assert.equal(moved.statusCode, 200, moved.body)
  } finally { await app.close(); await teardownTransferWorld(seed) }
})

dbTest('a missing source file rolls back the copy instead of leaving a document without bytes', async () => {
  const seed = await seedTransferWorld()
  const app = buildTransferApp(seed)
  try {
    const provider = createNativeKnowledgeProvider(seed.prisma)
    const stored = await seed.fileService.store({ organizationId: seed.organizationId,
      attribution: attributionFromActorContext(contextFor(seed, seed.ownerId, 'owner')),
      uploaderId: seed.ownerId,
      scope: { projectId: seed.projectId, teamId: seed.teamId, spaceId: seed.personalSpaceId },
      filename: 'research.txt', mime: 'text/plain', body: Readable.from(['Research']) })
    const page = await provider.createPage({ organizationId: seed.organizationId, spaceId: seed.personalSpaceId,
      title: 'Research file', kind: 'file', authorType: 'user',
      authorId: seed.ownerId, createdBy: seed.ownerId })
    await provider.addFileVersion({ organizationId: seed.organizationId, pageId: page.id,
      attachmentId: stored.attachment.id, authorType: 'user', authorId: seed.ownerId })
    seed.blobs.clear()
    const response = await transferAs(app, 'owner', { operation: 'copy', pageIds: [page.id],
      target: { spaceId: seed.projectSpaceId, parentPageId: null }, acknowledged: true })
    assert.equal(response.statusCode, 400, response.body)
    assert.equal(await seed.prisma.knowledgePage.count({
      where: { spaceId: seed.projectSpaceId, title: page.title },
    }), 0)
  } finally { await app.close(); await teardownTransferWorld(seed) }
})

dbTest('copied rich documents use independent embedded files while preserving literal examples', async () => {
  const seed = await seedTransferWorld()
  const app = buildTransferApp(seed)
  try {
    const provider = createNativeKnowledgeProvider(seed.prisma)
    const page = await provider.createPage({ organizationId: seed.organizationId, spaceId: seed.personalSpaceId,
      title: 'Illustrated research', authorType: 'user', authorId: seed.ownerId, createdBy: seed.ownerId })
    const stored = await seed.fileService.store({ organizationId: seed.organizationId,
      attribution: attributionFromActorContext(contextFor(seed, seed.ownerId, 'owner')),
      uploaderId: seed.ownerId, knowledgePageId: page.id,
      scope: { projectId: seed.projectId, teamId: seed.teamId, spaceId: seed.personalSpaceId },
      filename: 'diagram.svg', mime: 'image/svg+xml', body: Readable.from(['<svg></svg>']) })
    const originalUrl = `/api/attachments/${stored.attachment.id}`
    await provider.updatePage(page.id, { organizationId: seed.organizationId,
      body: `<p><img src="${originalUrl}" alt="Diagram"></p><code>${originalUrl}</code>`,
      authorType: 'user', authorId: seed.ownerId })
    const response = await transferAs(app, 'owner', { operation: 'copy', pageIds: [page.id],
      target: { spaceId: seed.projectSpaceId, parentPageId: null }, acknowledged: true })
    assert.equal(response.statusCode, 200, response.body)
    const copiedId = response.json().data.pages[0].pageId as string
    const attachment = await seed.prisma.attachment.findFirstOrThrow({ where: { knowledgePageId: copiedId } })
    const copy = await provider.getPage(seed.organizationId, copiedId)
    assert.ok(copy?.latestVersion?.body?.includes(`<img src="/api/attachments/${attachment.id}"`))
    assert.ok(copy?.latestVersion?.body?.includes(`<code>${originalUrl}</code>`))
    const source = await seed.prisma.attachment.findUniqueOrThrow({ where: { id: stored.attachment.id } })
    seed.blobs.delete(source.storageKey)
    assert.equal(seed.blobs.get(attachment.storageKey)?.toString(), '<svg></svg>')
  } finally { await app.close(); await teardownTransferWorld(seed) }
})
