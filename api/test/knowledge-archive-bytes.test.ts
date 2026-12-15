import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { Readable } from 'node:stream'
import test from 'node:test'

import { createNativeKnowledgeProvider, purgeArchiveFileCleanups, restoreArchivedPage } from '@nessie/knowledge'
import { ArchivedAttachmentPageError, attributionFromActorContext } from '@nessie/runtime'
import { contextFor, seedTransferWorld, teardownTransferWorld } from './knowledge-transfers-support.js'

const dbTest = process.env.DATABASE_URL ? test : test.skip

dbTest('restoring an archive cancels cleanup and another document keeps its shared bytes', async t => {
  const seed = await seedTransferWorld()
  t.after(() => teardownTransferWorld(seed))
  const { organizationId, fileService, prisma } = seed
  const provider = createNativeKnowledgeProvider(prisma)
  const attribution = attributionFromActorContext(contextFor(seed, seed.ownerId, 'owner'))
  const page = (title: string) => provider.createPage({ title, organizationId, projectId: seed.projectId,
    spaceId: seed.personalSpaceId,
    kind: 'file', authorType: 'user', authorId: seed.ownerId, createdBy: seed.ownerId })
  const [a, b] = await Promise.all([page('Draft'), page('Kept')])
  const store = (pageId: string) => fileService.store({ organizationId, knowledgePageId: pageId, attribution,
    uploaderId: seed.ownerId, filename: 'shared.txt', mime: 'text/plain', body: Readable.from(['content']),
    scope: { projectId: seed.projectId, teamId: seed.teamId, spaceId: seed.personalSpaceId } })
  const { attachment } = await store(a.id)
  for (const document of [a, b]) await provider.addFileVersion({ organizationId, pageId: document.id,
    attachmentId: attachment.id, authorType: 'user', authorId: seed.ownerId })
  const archive = async (pageId: string) => {
    const operationId = randomUUID()
    await provider.archivePage(organizationId, pageId, { operationId, cleanupAttribution: attribution })
    return operationId
  }
  const purge = (operationId: string) => purgeArchiveFileCleanups(prisma, fileService,
    { operationId, folderSync: false })
  const first = await archive(a.id)
  await assert.rejects(store(a.id), ArchivedAttachmentPageError)
  assert.equal(seed.blobs.size, 1)
  await restoreArchivedPage(prisma, organizationId, a.id, { operationId: first })
  assert.equal(await purge(first), 0)
  assert.equal((await provider.getPage(organizationId, a.id))?.latestVersion?.attachmentId, attachment.id)
  const superseded = await archive(a.id)
  await purgeArchiveFileCleanups(prisma, { purgeKnowledgePageFiles: async (...args) => {
    await restoreArchivedPage(prisma, organizationId, a.id, { operationId: superseded })
    await fileService.purgeKnowledgePageFiles(...args)
  } }, { operationId: superseded, folderSync: false })
  assert.equal((await provider.getPage(organizationId, a.id))?.latestVersion?.attachmentId, attachment.id)
  assert.equal(await purge(await archive(a.id)), 1)
  assert.ok(seed.blobs.has(attachment.storageKey))
  assert.equal((await provider.getPage(organizationId, b.id))?.latestVersion?.attachmentId, attachment.id)
  assert.equal(await purge(await archive(b.id)), 1)
  assert.equal(seed.blobs.size, 0)
  const dashboardPage = await page('Uploaded data')
  const retained = (await store(dashboardPage.id)).attachment
  await prisma.dashboardDataSource.create({ data: {
    organizationId, teamId: seed.teamId, name: 'Retained source', kind: 'static', authorityUserId: seed.ownerId,
    outputColumns: [], createdBy: seed.ownerId, createdByType: 'user',
    material: { create: { organizationId, kind: 'file', originalAttachmentId: retained.id, contentDigest: 'fixture',
      parser: 'csv', provenance: {} } },
  } })
  assert.equal(await purge(await archive(dashboardPage.id)), 1)
  assert.ok(seed.blobs.has(retained.storageKey))
  assert.equal((await prisma.attachment.findUniqueOrThrow({ where: { id: retained.id } })).knowledgePageId, null)
  assert.equal(await prisma.storageUsageEvent.count({ where: { attachmentId: attachment.id, operation: 'delete' } }), 1)
})
