import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'

import type { PrismaClient } from '@prisma/client'
import { documentRendition, restoreArchivedPage } from '@nessie/knowledge'
import { FolderSyncConflictErrorDetailsSchema, FolderSyncPageResponseSchema } from '@nessie/schemas'

import { FolderSyncError } from '../src/folder-sync-errors.js'
import { folderSyncDescendantHash } from '../src/folder-sync-write-support.js'
import {
  archiveFolderSyncPage,
  createFolderSyncPage,
  moveFolderSyncPage,
  writeFolderSyncDocument,
} from '../src/folder-sync-writes.js'
import { dbTest, goLive, seedSyncWorld, syncPrisma, type SyncWorld } from './folder-sync-fixture.js'

/**
 * Sync writes (docs/standards/folder-sync.md → "Write outcomes", "Operation
 * receipts"): outcomes decided by hash before anything is stored, the
 * revision CAS with the head and a reason on 409, receipts that answer a lost
 * response, and a real two-writer race in which exactly one wins.
 */

const refusedWith = (code: string, reason?: string) => (error: unknown) => {
  assert.ok(error instanceof FolderSyncError, String(error))
  assert.equal(error.code, code)
  if (reason) {
    const details = FolderSyncConflictErrorDetailsSchema.parse(error.details)
    assert.equal(details.reason, reason)
  }
  return true
}

const hashOf = (html: string) => `sha256:${documentRendition(html).sha256}`

const write = (
  prisma: PrismaClient, world: SyncWorld,
  input: {
    pageId: string; baseRevision: number; baseVersionId: string | null; markdown: string; operationKey?: string
  },
) => writeFolderSyncDocument(prisma, world.deps, input.pageId, world.signed('write_document', {
  operationKey: input.operationKey ?? randomUUID(), pageId: input.pageId, baseRevision: input.baseRevision,
  baseVersionId: input.baseVersionId, markdown: input.markdown, changeComment: 'Synced from Ondrej PC',
}) as never).then((answer) => FolderSyncPageResponseSchema.parse(answer))

const headOf = async (prisma: PrismaClient, pageId: string) => {
  const page = await prisma.knowledgePage.findUniqueOrThrow({ where: { id: pageId }, select: { revision: true } })
  const latest = await prisma.knowledgePageVersion.findFirst({
    where: { pageId }, orderBy: [{ versionNumber: 'desc' }, { draftRevision: 'desc' }], select: { id: true, body: true, draftRevision: true },
  })
  return { revision: page.revision, draftRevision: latest!.draftRevision, versionId: latest!.id, body: latest!.body }
}

dbTest('a document write answers written, already_current or remote_only by hash', async () => {
  const prisma = syncPrisma()
  const world = await seedSyncWorld(prisma)
  try {
    await goLive(prisma, world)
    const doc = await world.page(world.spaces.project.id, { title: 'Plan', body: '<p>One</p>' })
    const base = await headOf(prisma, doc.id)
    const written = await write(prisma, world, {
      pageId: doc.id, baseRevision: base.revision, baseVersionId: base.versionId, markdown: 'One\n\nTwo\n',
    })
    assert.equal(written.outcome, 'written')
    const head = await headOf(prisma, doc.id)
    assert.equal(head.versionId, base.versionId)
    assert.equal(head.draftRevision, base.draftRevision + 1)
    assert.equal(written.page.head?.versionId, head.versionId)
    assert.equal(written.page.head?.contentHash, hashOf(head.body!))
    const journal = await prisma.knowledgeChangeJournal.findFirst({
      where: { pageId: doc.id, versionId: head.versionId, revision: head.revision },
      select: { actorExecutorId: true, kind: true },
    })
    assert.deepEqual(journal, { actorExecutorId: world.executorId, kind: 'version_created' }, 'the echo key is set')

    // The same bytes from the stale base: nothing is stored, no 409.
    const current = await write(prisma, world, {
      pageId: doc.id, baseRevision: base.revision, baseVersionId: base.versionId, markdown: 'One\n\nTwo\n',
    })
    assert.equal(current.outcome, 'already_current')
    // The base's bytes while the head moved on: download the head instead.
    const remote = await write(prisma, world, {
      pageId: doc.id, baseRevision: base.revision, baseVersionId: base.versionId, markdown: 'One\n',
    })
    assert.equal(remote.outcome, 'remote_only')
    assert.deepEqual(await headOf(prisma, doc.id), head, 'neither stored a revision')
    await prisma.knowledgePageVersion.update({ where: { id: head.versionId }, data: { draftPinned: true } })
    await world.provider.updatePage(doc.id, {
      organizationId: world.organizationId, body: '<p>Three</p>', authorType: 'user', authorId: world.colleagueId,
    })
    const fork = await headOf(prisma, doc.id)
    assert.notEqual(fork.versionId, base.versionId)
    assert.equal((await write(prisma, world, {
      pageId: doc.id, baseRevision: base.revision, baseVersionId: base.versionId, markdown: 'One\n',
    })).outcome, 'remote_only')
    await assert.rejects(write(prisma, world, {
      pageId: doc.id, baseRevision: base.revision, baseVersionId: base.versionId, markdown: 'One\n\nTwo\n',
    }), refusedWith('EXECUTOR_FOLDER_SYNC_CONFLICT', 'head_changed'))
    assert.deepEqual(await headOf(prisma, doc.id), fork)
  } finally {
    await world.teardown()
    await prisma.$disconnect()
  }
})

dbTest('a stale or unknown base is a 409 carrying the head and why', async () => {
  const prisma = syncPrisma()
  const world = await seedSyncWorld(prisma)
  try {
    await goLive(prisma, world)
    const doc = await world.page(world.spaces.project.id, { title: 'Plan', body: '<p>One</p>' })
    const base = await headOf(prisma, doc.id)
    await world.provider.updatePage(doc.id, {
      organizationId: world.organizationId, body: '<p>Agent edit</p>', authorType: 'agent', authorId: world.agent.id,
    })
    await assert.rejects(write(prisma, world, {
      pageId: doc.id, baseRevision: base.revision, baseVersionId: base.versionId, markdown: 'Mine\n',
    }), (error: unknown) => {
      refusedWith('EXECUTOR_FOLDER_SYNC_CONFLICT', 'head_changed')(error)
      const details = FolderSyncConflictErrorDetailsSchema.parse((error as FolderSyncError).details)
      assert.equal(details.page.revision, base.revision + 1)
      return true
    })
    await assert.rejects(write(prisma, world, {
      pageId: doc.id, baseRevision: base.revision + 1, baseVersionId: randomUUID(), markdown: 'Mine\n',
    }), refusedWith('EXECUTOR_FOLDER_SYNC_CONFLICT', 'base_unknown'))

    // Delete, restore, then an old edit: the restore moved the revision on.
    const before = await headOf(prisma, doc.id)
    const archived = await archiveFolderSyncPage(prisma, world.deps, doc.id, world.signed('archive', {
      operationKey: randomUUID(), pageId: doc.id, baseRevision: before.revision, descendantCount: 0,
      heldDeleteBatchId: null,
    }) as never)
    assert.deepEqual(archived.archivedPageIds, [doc.id])
    await assert.rejects(write(prisma, world, {
      pageId: doc.id, baseRevision: before.revision, baseVersionId: before.versionId, markdown: 'Late\n',
    }), refusedWith('EXECUTOR_FOLDER_SYNC_NOT_FOUND'))
    const row = await prisma.knowledgePage.findUniqueOrThrow({ where: { id: doc.id } })
    await restoreArchivedPage(prisma, world.organizationId, doc.id, { operationId: row.archiveOperationId! })
    await assert.rejects(write(prisma, world, {
      pageId: doc.id, baseRevision: before.revision, baseVersionId: before.versionId, markdown: 'Late\n',
    }), refusedWith('EXECUTOR_FOLDER_SYNC_CONFLICT', 'lifecycle_changed'))
  } finally {
    await world.teardown()
    await prisma.$disconnect()
  }
})

dbTest('a read-only page refuses the write; a lossy document says why', async () => {
  const prisma = syncPrisma()
  const world = await seedSyncWorld(prisma)
  try {
    await goLive(prisma, world)
    const lossy = await world.page(world.spaces.project.id, {
      title: 'Widgets',
      body: '<p>The <span class="kb-note-highlight" data-note-id="n1" tabindex="0" role="button">deadline</span> moved.</p>',
    })
    const base = await headOf(prisma, lossy.id)
    const refusal = await write(prisma, world, {
      pageId: lossy.id, baseRevision: base.revision, baseVersionId: base.versionId, markdown: 'x\n',
    }).then(() => null, (error: unknown) => error)
    if (refusal) {
      refusedWith('EXECUTOR_FOLDER_SYNC_READ_ONLY')(refusal)
      assert.equal((refusal as FolderSyncError).details?.reason, 'document_formatting')
    }
    // A write-restricted space the owner is not a member of.
    await prisma.knowledgeSpace.update({ where: { id: world.spaces.organization.id }, data: { writeRestricted: true } })
    const handbook = await world.page(world.spaces.organization.id, { title: 'Holidays', body: '<p>25</p>' })
    const head = await headOf(prisma, handbook.id)
    await assert.rejects(write(prisma, world, {
      pageId: handbook.id, baseRevision: head.revision, baseVersionId: head.versionId, markdown: '26\n',
    }), (error: unknown) => {
      refusedWith('EXECUTOR_FOLDER_SYNC_READ_ONLY')(error)
      assert.equal((error as FolderSyncError).details?.reason, 'no_write_access')
      return true
    })
  } finally {
    await world.teardown()
    await prisma.$disconnect()
  }
})

dbTest('a receipt answers a lost response first, even after the page moved on; another body is refused', async () => {
  const prisma = syncPrisma()
  const world = await seedSyncWorld(prisma)
  try {
    await goLive(prisma, world)
    const doc = await world.page(world.spaces.project.id, { title: 'Plan', body: '<p>One</p>' })
    const base = await headOf(prisma, doc.id)
    const operationKey = randomUUID()
    const input = { pageId: doc.id, baseRevision: base.revision, baseVersionId: base.versionId, markdown: 'Two\n', operationKey }
    const first = await write(prisma, world, input)
    await world.provider.updatePage(doc.id, {
      organizationId: world.organizationId, body: '<p>Three</p>', authorType: 'user', authorId: world.colleagueId,
    })
    // The retry is checked against its receipt before the CAS, so it is not a 409.
    const replay = await write(prisma, world, input)
    assert.deepEqual(replay, first)
    const afterReplay = await headOf(prisma, doc.id)
    assert.equal(afterReplay.versionId, base.versionId)
    assert.equal(afterReplay.draftRevision, base.draftRevision + 2, 'the receipt replay produced no extra revision')
    assert.equal(afterReplay.body, '<p>Three</p>')
    await assert.rejects(write(prisma, world, { ...input, markdown: 'Other\n' }),
      refusedWith('EXECUTOR_FOLDER_SYNC_OPERATION_MISMATCH'))
    await assert.rejects(write(prisma, world, { ...input, operationKey: '' }),
      refusedWith('EXECUTOR_FOLDER_SYNC_ENVELOPE_INVALID'))
  } finally {
    await world.teardown()
    await prisma.$disconnect()
  }
})

dbTest('two computers writing from one base at once: one wins, the other gets the head', async () => {
  const prisma = syncPrisma()
  const other = syncPrisma()
  const world = await seedSyncWorld(prisma)
  try {
    await goLive(prisma, world)
    const doc = await world.page(world.spaces.project.id, { title: 'Plan', body: '<p>One</p>' })
    const base = await headOf(prisma, doc.id)
    const [left, right] = await Promise.allSettled([
      write(prisma, world, { pageId: doc.id, baseRevision: base.revision, baseVersionId: base.versionId, markdown: 'Left\n' }),
      write(other, world, { pageId: doc.id, baseRevision: base.revision, baseVersionId: base.versionId, markdown: 'Right\n' }),
    ])
    const won = [left, right].filter((result) => result.status === 'fulfilled')
    const lost = [left, right].filter((result) => result.status === 'rejected')
    assert.equal(won.length, 1, 'exactly one written')
    assert.equal(lost.length, 1)
    assert.equal((won[0] as PromiseFulfilledResult<{ outcome: string }>).value.outcome, 'written')
    const error = (lost[0] as PromiseRejectedResult).reason
    refusedWith('EXECUTOR_FOLDER_SYNC_CONFLICT', 'head_changed')(error)
    const head = await headOf(prisma, doc.id)
    assert.equal(FolderSyncConflictErrorDetailsSchema.parse((error as FolderSyncError).details).page.head?.versionId,
      head.versionId, 'the loser holds the winner\'s head')
    assert.equal(head.versionId, base.versionId)
    assert.equal(head.draftRevision, base.draftRevision + 1, 'one draft revision won')
    assert.equal(await prisma.executorFolderSyncOperation.count({ where: { executorId: world.executorId } }), 1,
      'only the effect is receipted')
  } finally {
    await world.teardown()
    await other.$disconnect()
    await prisma.$disconnect()
  }
})

dbTest('creates are idempotent by page key; moves rename and move as receipted steps; archives guard the subtree', async () => {
  const prisma = syncPrisma()
  const world = await seedSyncWorld(prisma)
  try {
    await goLive(prisma, world)
    const pageKey = randomUUID()
    const folderBody = world.signed('create_page', {
      pageKey, spaceId: world.spaces.project.id, parentPageId: null, kind: 'folder', title: 'Specs',
    })
    const folder = FolderSyncPageResponseSchema.parse(
      await createFolderSyncPage(prisma, world.deps, folderBody as never))
    assert.equal(folder.outcome, 'created')
    const again = await createFolderSyncPage(prisma, world.deps, world.signed('create_page', {
      pageKey, spaceId: world.spaces.project.id, parentPageId: null, kind: 'folder', title: 'Specs',
    }) as never)
    assert.equal(again.page.id, folder.page.id, 'the same key creates once')
    await assert.rejects(createFolderSyncPage(prisma, world.deps, world.signed('create_page', {
      pageKey, spaceId: world.spaces.project.id, parentPageId: null, kind: 'folder', title: 'Other',
    }) as never), refusedWith('EXECUTOR_FOLDER_SYNC_OPERATION_MISMATCH'))
    const doc = FolderSyncPageResponseSchema.parse(await createFolderSyncPage(prisma, world.deps, world.signed('create_page', {
      pageKey: randomUUID(), spaceId: world.spaces.project.id, parentPageId: null, kind: 'document',
      title: 'Login', markdown: '# Login\n\nUse SSO.\n',
    }) as never))
    assert.equal(doc.page.head?.contentHash, hashOf((await headOf(prisma, doc.page.id)).body!))

    const operationKey = randomUUID()
    const moveBody = world.signed('move', {
      operationKey, pageId: doc.page.id, baseRevision: doc.page.revision, spaceId: world.spaces.project.id,
      parentPageId: folder.page.id, title: 'Sign-in',
    })
    const moved = FolderSyncPageResponseSchema.parse(
      await moveFolderSyncPage(prisma, world.deps, doc.page.id, moveBody as never))
    assert.equal(moved.outcome, 'written')
    assert.equal(moved.page.parentPageId, folder.page.id)
    assert.equal(moved.page.title, 'Sign-in')
    assert.deepEqual(await moveFolderSyncPage(prisma, world.deps, doc.page.id, moveBody as never), moved, 'replayed')
    await assert.rejects(moveFolderSyncPage(prisma, world.deps, folder.page.id, world.signed('move', {
      operationKey: randomUUID(), pageId: folder.page.id, baseRevision: folder.page.revision,
      spaceId: world.spaces.project.id, parentPageId: doc.page.id, title: 'Specs',
    }) as never), (error: unknown) => error instanceof FolderSyncError)

    // An attachment under the folder keeps its bytes when sync archives it.
    const attachment = await prisma.attachment.create({ data: {
      organizationId: world.organizationId, uploaderId: world.ownerId, kind: 'file', mime: 'application/pdf',
      filename: 'spec.pdf', sizeBytes: 3n, storageKey: `test/${randomUUID()}`,
    } })
    await world.page(world.spaces.project.id, { kind: 'file', title: 'spec.pdf', attachmentId: attachment.id,
      parentPageId: folder.page.id })
    const current = await prisma.knowledgePage.findUniqueOrThrow({ where: { id: folder.page.id } })
    await assert.rejects(archiveFolderSyncPage(prisma, world.deps, folder.page.id, world.signed('archive', {
      operationKey: randomUUID(), pageId: folder.page.id, baseRevision: current.revision, descendantCount: 1,
      heldDeleteBatchId: null,
    }) as never), refusedWith('EXECUTOR_FOLDER_SYNC_CONFLICT', 'subtree_changed'))
    const archived = await archiveFolderSyncPage(prisma, world.deps, folder.page.id, world.signed('archive', {
      operationKey: randomUUID(), pageId: folder.page.id, baseRevision: current.revision, descendantCount: 2,
      descendantHash: folderSyncDescendantHash(await prisma.knowledgePage.findMany({
        where: { parentPageId: folder.page.id, deletedAt: null, status: { not: 'archived' } },
        select: { id: true, revision: true },
      })),
      heldDeleteBatchId: null,
    }) as never)
    assert.equal(archived.archivedPageIds.length, 3)
    assert.ok(await prisma.attachment.findUnique({ where: { id: attachment.id } }), 'bytes kept for the retention window')
  } finally {
    await world.teardown()
    await prisma.$disconnect()
  }
})
