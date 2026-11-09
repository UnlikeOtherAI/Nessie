import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'

import type { PrismaClient } from '@prisma/client'

import { FolderSyncError } from '../src/folder-sync-errors.js'
import { folderSyncDescendantHash } from '../src/folder-sync-write-support.js'
import { archiveFolderSyncPage, moveFolderSyncPage } from '../src/folder-sync-writes.js'
import { dbTest, goLive, seedSyncWorld, syncPrisma, type SyncWorld } from './folder-sync-fixture.js'

/**
 * A sync archive takes only what the computer was shown. The subtree walk
 * under an archive finds every live child, the agent-private ones too; a
 * delete on a computer that never saw them must not archive them
 * (and have the purge sweep free their bytes 30 days later), however the
 * count it planned on happens to come out.
 */

const archive = async (prisma: PrismaClient, world: SyncWorld, pageId: string, descendantCount: number) => {
  const row = await prisma.knowledgePage.findUniqueOrThrow({ where: { id: pageId } })
  return archiveFolderSyncPage(prisma, world.deps, pageId, world.signed('archive', {
    operationKey: randomUUID(), pageId, baseRevision: row.revision, heldDeleteBatchId: null, descendantCount,
  }) as never)
}

const refusedReadOnly = (error: unknown) => {
  assert.ok(error instanceof FolderSyncError, String(error))
  assert.equal(error.code, 'EXECUTOR_FOLDER_SYNC_READ_ONLY')
  return true
}

for (const hidden of [{ name: 'agent-private' }]) {
  dbTest(`a folder holding one ${hidden.name} child is not archived from a computer, whatever count it sends`, async () => {
    const prisma = syncPrisma()
    const world = await seedSyncWorld(prisma)
    try {
      await goLive(prisma, world)
      const folder = await world.page(world.spaces.project.id, { kind: 'folder', title: 'Specs' })
      const shown = await world.page(world.spaces.project.id, { title: 'Shown', body: '<p>x</p>', parentPageId: folder.id })
      const secret = await world.page(world.spaces.project.id, {
        title: 'Secret', body: '<p>y</p>', parentPageId: folder.id, privateToAgentId: world.agent.id,
      })
      // The count the computer planned on (1), and one that a stale +1 makes match the walk (2).
      for (const count of [1, 2]) await assert.rejects(archive(prisma, world, folder.id, count), refusedReadOnly)
      const rows = await prisma.knowledgePage.findMany({ where: { id: { in: [folder.id, shown.id, secret.id] } } })
      assert.deepEqual(rows.map((row) => row.status === 'archived'), [false, false, false])
      // The shown child alone may still be deleted from the computer.
      const answer = await archive(prisma, world, shown.id, 0)
      assert.deepEqual(answer.archivedPageIds, [shown.id])
    } finally {
      await world.teardown()
      await prisma.$disconnect()
    }
  })
}

// A restricted document is the owner's own and is on the computer, so the folder goes with it.
dbTest('a folder holding a restricted child is archived with it when the computer counts it', async () => {
  const prisma = syncPrisma()
  const world = await seedSyncWorld(prisma)
  try {
    await goLive(prisma, world)
    const folder = await world.page(world.spaces.project.id, { kind: 'folder', title: 'Board' })
    const minutes = await world.page(world.spaces.project.id, {
      title: 'Minutes', body: '<p>y</p>', parentPageId: folder.id, sensitivityTier: 'restricted',
    })
    const row = await prisma.knowledgePage.findUniqueOrThrow({ where: { id: folder.id } })
    const answer = await archiveFolderSyncPage(prisma, world.deps, folder.id, world.signed('archive', {
      operationKey: randomUUID(), pageId: folder.id, baseRevision: row.revision, heldDeleteBatchId: null,
      descendantCount: 1,
      descendantHash: folderSyncDescendantHash([
        await prisma.knowledgePage.findUniqueOrThrow({ where: { id: minutes.id } }),
      ]),
    }) as never)
    assert.deepEqual([...answer.archivedPageIds].sort(), [folder.id, minutes.id].sort())
  } finally {
    await world.teardown()
    await prisma.$disconnect()
  }
})

dbTest('a spreadsheet is neither moved nor archived from a computer (R1)', async () => {
  const prisma = syncPrisma()
  const world = await seedSyncWorld(prisma)
  try {
    await goLive(prisma, world)
    const sheet = await world.page(world.spaces.project.id, { kind: 'spreadsheet', title: 'Budget' })
    await assert.rejects(archive(prisma, world, sheet.id, 0), refusedReadOnly)
    const row = await prisma.knowledgePage.findUniqueOrThrow({ where: { id: sheet.id } })
    await assert.rejects(moveFolderSyncPage(prisma, world.deps, sheet.id, world.signed('move', {
      operationKey: randomUUID(), pageId: sheet.id, baseRevision: row.revision,
      spaceId: world.spaces.project.id, parentPageId: null, title: 'Budget 2',
    }) as never), refusedReadOnly)
  } finally {
    await world.teardown()
    await prisma.$disconnect()
  }
})
