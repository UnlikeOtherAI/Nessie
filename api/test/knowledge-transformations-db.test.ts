import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { Readable } from 'node:stream'
import test from 'node:test'
import { createNativeKnowledgeProvider, allKnowledgePageVersionsReadable, createSpreadsheetService,
  stageFileConversion, pinKnowledgeTransformationSource } from '@nessie/knowledge'
import { attributionFromActorContext, createFileService, type Storage } from '@nessie/runtime'
import { extractKnowledgeArchive, sweepArchiveStaging } from '../src/services/knowledge-archive-extraction.js'
import { contextFor, seedTransferWorld, teardownTransferWorld } from './knowledge-transfers-support.js'

const dbTest = process.env.DATABASE_URL ? test : test.skip
dbTest('interrupted archive stages resume once; derived names retain the complete source boundary after edits', async () => {
  const seed = await seedTransferWorld()
  const provider = createNativeKnowledgeProvider(seed.prisma)
  const actor = contextFor(seed, seed.ownerId, 'owner')
  const attribution = attributionFromActorContext(actor)
  try {
    const stored = await seed.fileService.store({ organizationId: seed.organizationId, uploaderId: seed.ownerId,
      filename: 'private.zip', mime: 'application/zip', body: Readable.from(['test']), attribution })
    const page = await provider.createPage({ organizationId: seed.organizationId, spaceId: seed.projectSpaceId,
      title: 'private.zip', kind: 'file', attachmentId: stored.attachment.id, authorId: seed.ownerId,
      authorType: 'user', createdBy: seed.ownerId,
      basisScopes: [{ scopeType: 'channel', scopeId: seed.channelId }],
      disclosureSources: [{ sourceChannelId: seed.channelId, sourceAuthorUserId: null }] })
    const names = ['Secret folder/first.txt', 'Secret folder/second.txt']
    const input = { actor, page, version: page.latestVersion!,
      history: await provider.listVersions(seed.organizationId, page.id),
      title: 'private', revalidate: async () => undefined,
      unpacked: { entries: names.map(name => ({ name, size: 4, compressedSize: 4, isDirectory: false, isText: true })),
        files: new Map(names.map(name => [name, Buffer.from('test')])) } }
    let stores = 0
    const failing = { ...seed.fileService, store: async (...args: Parameters<typeof seed.fileService.store>) => {
      if (++stores === 2) throw new Error('interrupted between members')
      return seed.fileService.store(...args)
    } }
    await assert.rejects(extractKnowledgeArchive({
      prisma: seed.prisma, provider, fileService: failing,
    }, input), /interrupted/)
    assert.equal(await seed.prisma.knowledgePage.count({ where: { spaceId: seed.projectSpaceId } }), 1)
    const deps = { prisma: seed.prisma, provider, fileService: seed.fileService }
    const [first, second] = await Promise.all([
      extractKnowledgeArchive(deps, input), extractKnowledgeArchive(deps, input),
    ])
    assert.equal(first.folderId, second.folderId)
    assert.equal(await seed.prisma.attachment.count({ where: { organizationId: seed.organizationId } }), 3)
    const receipt = await seed.prisma.knowledgePageCreationReceipt.findFirstOrThrow({ where: {
      organizationId: seed.organizationId, pageId: first.folderId,
    } })
    assert.equal(receipt.createdRevision, 0, 'folders complete without a version')
    assert.equal(receipt.stagedAttachments, null)
    assert.equal(receipt.stagedAt, null)
    const folder = await provider.getPage(seed.organizationId, first.folderId)
    assert.ok(folder)
    const denied = { kind: 'user' as const, userId: seed.outsiderId, scopes: [] }
    assert.equal(await allKnowledgePageVersionsReadable(provider, folder, denied), false)
    const renamed = await provider.updatePage(folder.id, { organizationId: seed.organizationId,
      title: 'Still private', metadata: {}, authorId: seed.ownerId, authorType: 'user' })
    assert.deepEqual(renamed?.metadataDisclosure, folder.metadataDisclosure)
    assert.equal(await allKnowledgePageVersionsReadable(provider, renamed!, denied), false)
    const readable = { ...denied, userId: seed.ownerId, scopes: [{ scopeType: 'channel', scopeId: seed.channelId }] }
    assert.equal(await allKnowledgePageVersionsReadable(provider, renamed!, readable), true)
    const listing = await provider.listPageSummaries!({ organizationId: seed.organizationId,
      spaceId: seed.projectSpaceId, disclosureViewer: denied })
    assert.equal(listing.some(row => row.id === folder.id), false)
    const found = await provider.searchPages({ organizationId: seed.organizationId, spaceId: seed.projectSpaceId,
      query: 'Secret folder', disclosureViewer: denied })
    assert.equal(found.items.length, 0)
    assert.deepEqual(await extractKnowledgeArchive(deps, input), { folderId: folder.id, title: 'Still private' })
    await provider.archivePage(seed.organizationId, folder.id)
    await assert.rejects(extractKnowledgeArchive(deps, input), /Extracted folder is no longer available/)
    assert.equal(await seed.prisma.attachment.count({ where: { organizationId: seed.organizationId } }), 3)
    assert.equal(await seed.prisma.knowledgePage.count({ where: { spaceId: seed.projectSpaceId } }), 5)
  } finally { await teardownTransferWorld(seed) }
})

dbTest('expired archive staging retires bytes durably and keeps its retry identity', async () => {
  const seed = await seedTransferWorld()
  try {
    const stored = await seed.fileService.store({ organizationId: seed.organizationId, uploaderId: seed.ownerId,
      filename: 'part.txt', mime: 'text/plain', body: Readable.from(['part']),
      attribution: { organizationId: seed.organizationId, actorId: seed.ownerId } })
    const receipt = await seed.prisma.knowledgePageCreationReceipt.create({ data: {
      organizationId: seed.organizationId, teamId: seed.teamId, spaceId: seed.projectSpaceId,
      actorType: 'user', actorId: seed.ownerId, key: randomUUID(), inputHash: 'test', contentHash: 'test',
      createdRevision: 0, stagedAt: new Date(0), stagedAttachments: [{ path: 'part.txt', attachmentId: stored.attachment.id }],
    } })
    await sweepArchiveStaging(seed.prisma, seed.fileService)
    const retained = await seed.prisma.knowledgePageCreationReceipt.findUniqueOrThrow({ where: { id: receipt.id } })
    assert.equal(retained.key, receipt.key)
    assert.ok(seed.blobs.has(stored.attachment.storageKey), 'byte deletion follows the cleanup-intent transaction')
    await seed.fileService.retryFileDeletions()
    assert.equal(seed.blobs.has(stored.attachment.storageKey), false)
  } finally { await teardownTransferWorld(seed) }
})

dbTest('archive rollback preserves live bytes; failed deletion resumes without double accounting', async () => {
  const seed = await seedTransferWorld()
  const provider = createNativeKnowledgeProvider(seed.prisma)
  const attribution = { organizationId: seed.organizationId, actorId: seed.ownerId }
  try {
    const root = await provider.createPage({ organizationId: seed.organizationId, spaceId: seed.projectSpaceId,
      kind: 'folder', title: 'Delete', authorId: seed.ownerId, authorType: 'user', createdBy: seed.ownerId })
    for (const name of ['one', 'two']) {
      const stored = await seed.fileService.store({ organizationId: seed.organizationId, uploaderId: seed.ownerId,
        filename: name, mime: 'text/plain', body: Readable.from(['bytes']), attribution })
      await provider.createPage({ organizationId: seed.organizationId, spaceId: seed.projectSpaceId,
        kind: 'file', title: name, parentPageId: root.id, attachmentId: stored.attachment.id,
        authorId: seed.ownerId, authorType: 'user', createdBy: seed.ownerId })
    }
    await assert.rejects(provider.archivePage(seed.organizationId, root.id, {
      scheduleFileCleanup: async (tx, ids) => {
        await seed.fileService.scheduleKnowledgePageFileCleanup(tx, ids, seed.organizationId, attribution)
        throw new Error('archive rollback')
      },
    }), /archive rollback/)
    assert.equal((await provider.getPage(seed.organizationId, root.id))?.status, 'published')
    assert.equal(seed.blobs.size, 2)
    assert.equal(await seed.prisma.attachmentDeletionReceipt.count({
      where: { organizationId: seed.organizationId },
    }), 0)
    await provider.archivePage(seed.organizationId, root.id, { scheduleFileCleanup: (tx, ids) =>
      seed.fileService.scheduleKnowledgePageFileCleanup(tx, ids, seed.organizationId, attribution) })
    let calls = 0
    const storage = { delete: async (key: string) => {
      if (++calls === 2) throw new Error('second object unavailable')
      seed.blobs.delete(key)
    } } as Storage
    const restarted = createFileService({ prisma: seed.prisma, storage, maxUploadBytes: 1000 })
    await restarted.retryFileDeletions()
    assert.equal(seed.blobs.size, 1)
    await seed.prisma.attachmentDeletionReceipt.updateMany({ where: { organizationId: seed.organizationId,
      completedAt: null }, data: { nextAttemptAt: new Date(0) } })
    await seed.fileService.retryFileDeletions()
    await seed.fileService.retryFileDeletions()
    assert.equal(seed.blobs.size, 0)
    const usage = await seed.prisma.storageUsageEvent.aggregate({ where: { organizationId: seed.organizationId },
      _sum: { deltaBytes: true } })
    assert.equal(usage._sum.deltaBytes, 0n)
    const buckets = await seed.prisma.storageUsageEvent.groupBy({
      by: ['projectId', 'teamId', 'spaceId', 'uploaderId'], where: { organizationId: seed.organizationId },
      _sum: { deltaBytes: true },
    })
    assert.ok(buckets.every(bucket => bucket._sum.deltaBytes === 0n), 'cleanup settles the original storage buckets')
  } finally { await teardownTransferWorld(seed) }
})

dbTest('concurrent conversion retries create one lineage-preserving spreadsheet and one queued parse', async () => {
  const seed = await seedTransferWorld()
  const provider = createNativeKnowledgeProvider(seed.prisma)
  const actor = contextFor(seed, seed.ownerId, 'owner')
  try {
    const stored = await seed.fileService.store({ organizationId: seed.organizationId, uploaderId: seed.ownerId,
      filename: 'numbers.csv', mime: 'text/csv', body: Readable.from(['Name,Value\nA,10\n']),
      attribution: attributionFromActorContext(actor) })
    const page = await provider.createPage({ organizationId: seed.organizationId, spaceId: seed.projectSpaceId,
      kind: 'file', title: 'numbers.csv', attachmentId: stored.attachment.id, authorId: seed.ownerId,
      authorType: 'user', createdBy: seed.ownerId, basisScopes: [{ scopeType: 'channel', scopeId: seed.channelId }] })
    const service = createSpreadsheetService({ prisma: seed.prisma, fileService: seed.fileService,
      createPage: provider.createPage, createPageInTransaction: provider.createPageInTransaction,
      addSpreadsheetVersionInTransaction: provider.addSpreadsheetVersionInTransaction,
      addFileVersion: provider.addFileVersion })
    const input = { organizationId: seed.organizationId, pageId: page.id,
      actor: { type: 'user' as const, id: seed.ownerId, displayName: null }, attribution: attributionFromActorContext(actor),
      source: pinKnowledgeTransformationSource(page, page.latestVersion!,
        await provider.listVersions(seed.organizationId, page.id)),
      revalidate: async () => undefined }
    const [first, second] = await Promise.all([
      stageFileConversion(service, input), stageFileConversion(service, input),
    ])
    assert.equal(first.page.id, second.page.id)
    assert.deepEqual(first.page.latestVersion?.basisScopes, page.latestVersion?.basisScopes)
    assert.equal(await allKnowledgePageVersionsReadable(provider, first.page,
      { kind: 'user', userId: seed.outsiderId, scopes: [] }), false)
    const jobs = await seed.prisma.$queryRaw<Array<{ count: bigint }>>`SELECT count(*) FROM queue_jobs
      WHERE topic = 'spreadsheet.import' AND payload->>'pageId' = ${first.page.id}`
    assert.equal(jobs[0]?.count, 1n)
    await provider.updatePage(page.id, { organizationId: seed.organizationId, title: 'changed.csv',
      authorId: seed.ownerId, authorType: 'user' })
    await assert.rejects(stageFileConversion(service, input), /changed/)
  } finally { await teardownTransferWorld(seed) }
})
