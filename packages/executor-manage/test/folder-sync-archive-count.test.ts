import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'

import type { PrismaClient } from '@prisma/client'

import { archiveFolderSyncPage } from '../src/folder-sync-writes.js'
import { folderSyncDescendantHash } from '../src/folder-sync-write-support.js'
import { FolderSyncError } from '../src/folder-sync-errors.js'
import { dbTest, goLive, seedSyncWorld, syncPrisma, type SyncWorld } from './folder-sync-fixture.js'

/**
 * A folder deleted on the computer is archived with the descendant count the
 * daemon planned on (the live children it mirrors). A child archived earlier
 * in Nessie is in no mirror: it must not turn every such delete into a
 * `subtree_changed` 409, pass after pass.
 */

const archive = async (
  prisma: PrismaClient, world: SyncWorld, pageId: string, descendants: readonly { id: string; revision: number }[],
) => {
  const row = await prisma.knowledgePage.findUniqueOrThrow({ where: { id: pageId } })
  return archiveFolderSyncPage(prisma, world.deps, pageId, world.signed('archive', {
    operationKey: randomUUID(), pageId, baseRevision: row.revision, heldDeleteBatchId: null,
    descendantCount: descendants.length, descendantHash: folderSyncDescendantHash(descendants),
  }) as never)
}

dbTest('a folder holding a child archived earlier is archived with its live descendant count', async () => {
  const prisma = syncPrisma()
  const world = await seedSyncWorld(prisma)
  try {
    await goLive(prisma, world)
    const folder = await world.page(world.spaces.project.id, { kind: 'folder', title: 'Specs' })
    const kept = await world.page(world.spaces.project.id, { title: 'Live', body: '<p>x</p>', parentPageId: folder.id })
    const old = await world.page(world.spaces.project.id, { title: 'Old', body: '<p>x</p>', parentPageId: folder.id })
    await world.provider.archivePage(world.organizationId, old.id)
    const earlier = (await prisma.knowledgePage.findUniqueOrThrow({ where: { id: old.id } })).archiveOperationId
    const answer = await archive(prisma, world, folder.id, [kept])
    // What this archive took, and not the child an earlier one did.
    assert.deepEqual([...answer.archivedPageIds].sort(), [folder.id, kept.id].sort())
    // The earlier archive keeps its own operation, so its restore stays its own.
    assert.equal((await prisma.knowledgePage.findUniqueOrThrow({ where: { id: old.id } })).archiveOperationId, earlier)
  } finally {
    await world.teardown()
    await prisma.$disconnect()
  }
})

dbTest('a child edit after the pull refuses the folder archive even when its root and descendant count are unchanged', async () => {
  const prisma = syncPrisma()
  const world = await seedSyncWorld(prisma)
  try {
    await goLive(prisma, world)
    const folder = await world.page(world.spaces.project.id, { kind: 'folder', title: 'Plans' })
    const child = await world.page(world.spaces.project.id, { title: 'Plan', body: '<p>Before</p>', parentPageId: folder.id })
    await world.provider.updatePage(child.id, {
      organizationId: world.organizationId, body: '<p>An edit the computer has not downloaded</p>',
      authorType: 'user', authorId: world.ownerId,
    })
    assert.equal((await prisma.knowledgePage.findUniqueOrThrow({ where: { id: folder.id } })).revision, folder.revision)
    await assert.rejects(archive(prisma, world, folder.id, [child]), (error: unknown) => {
      assert.ok(error instanceof FolderSyncError)
      assert.equal(error.code, 'EXECUTOR_FOLDER_SYNC_CONFLICT')
      assert.equal((error.details as { reason: string }).reason, 'subtree_changed')
      return true
    })
    const rows = await prisma.knowledgePage.findMany({ where: { id: { in: [folder.id, child.id] } } })
    assert.ok(rows.every((row) => row.status !== 'archived'))
    assert.ok(rows.every((row) => row.archiveOperationId === null))
  } finally {
    await world.teardown()
    await prisma.$disconnect()
  }
})
