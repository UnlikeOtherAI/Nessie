import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { Readable } from 'node:stream'
import test from 'node:test'

import type { PrismaClient } from '@prisma/client'
import { knowledgeChangeRetentionCutoff } from '@nessie/knowledge'
import {
  FOLDER_SYNC_CONFLICT_REASONS,
  FOLDER_SYNC_CONFLICT_REASON_KIND,
  FOLDER_SYNC_JOURNAL_RETENTION_MARGIN_DAYS,
  FOLDER_SYNC_RETENTION_DAYS,
  FolderSyncReportResponseSchema,
  FolderSyncStatusResponseSchema,
  type ConflictReport,
} from '@nessie/schemas'

import { FolderSyncError } from '../src/folder-sync-errors.js'
import {
  decideFolderSyncHeldDeletes,
  listFolderSyncComputers,
  readFolderSyncStatus,
  resolveFolderSyncConflict,
} from '../src/folder-sync-person.js'
import { reportFolderSync } from '../src/folder-sync-report.js'
import {
  folderSyncArchivedBytesCutoff,
  purgeArchivedFolderSyncBytes,
  pruneFolderSyncReceipts,
} from '../src/folder-sync-sweeps.js'
import { archiveFolderSyncPage } from '../src/folder-sync-writes.js'
import { dbTest, goLive, seedSyncWorld, syncPrisma, type SyncWorld } from './folder-sync-fixture.js'

/**
 * Reports and what people do with them (docs/standards/folder-sync.md →
 * "Conflict resolution", "Guarded resolution"): conflict rows stored once and
 * reopened by a re-report, one alert per new row and per health transition,
 * the person's decisions relayed, and the retention sweeps.
 */

const counts = { entries: 3, pendingUploads: 0, pendingDownloads: 0, openConflicts: 1, waiting: 0, errors: 0,
  heldDeletes: 0, notSynced: 0 }

const report = (
  prisma: PrismaClient, world: SyncWorld,
  input: { state?: string; conflicts?: ConflictReport[]; resolved?: unknown[]; heldDeletes?: unknown } = {},
) => reportFolderSync(prisma, world.signed('report', {
  state: input.state ?? 'needs_attention', counts, lastReconcileAt: new Date().toISOString(),
  heldDeletes: input.heldDeletes ?? null, conflicts: input.conflicts ?? [], resolved: input.resolved ?? [],
}) as never).then((outcome) => ({ ...outcome, response: FolderSyncReportResponseSchema.parse(outcome.response) }))

const conflict = (occurredAt: string, clientConflictId = randomUUID()): ConflictReport => ({
  clientConflictId, kind: 'conflicted_copy', reason: 'edited_on_both_sides', relPath: 'Specs/Plan.md',
  pageId: null, copy: { relPath: 'Specs/Plan (conflicted copy).md', pageId: null }, occurredAt, headVersionId: null,
})

dbTest('every wire conflict reason survives a report and an owner read against the migrated database', async () => {
  const prisma = syncPrisma()
  const world = await seedSyncWorld(prisma)
  try {
    await goLive(prisma, world)
    await report(prisma, world, { conflicts: FOLDER_SYNC_CONFLICT_REASONS.map((reason) => ({
      ...conflict(new Date().toISOString()), reason, kind: FOLDER_SYNC_CONFLICT_REASON_KIND[reason],
    })) })
    const status = FolderSyncStatusResponseSchema.parse(
      await readFolderSyncStatus(prisma, world.owner, world.executorId))
    assert.deepEqual(status.conflicts?.items.map((row) => row.reason).sort(), [...FOLDER_SYNC_CONFLICT_REASONS].sort())
  } finally {
    await world.teardown()
    await prisma.$disconnect()
  }
})

dbTest('conflict rows are stored once, ring once, and a re-report reopens a resolving row', async () => {
  const prisma = syncPrisma()
  const world = await seedSyncWorld(prisma)
  try {
    await goLive(prisma, world)
    const first = conflict('2026-11-03T10:00:00.000Z')
    await report(prisma, world, { conflicts: [first] })
    await report(prisma, world, { conflicts: [first] })
    const rows = await prisma.executorFolderSyncConflict.findMany({ where: { executorId: world.executorId } })
    assert.equal(rows.length, 1)
    assert.equal(await prisma.userAlert.count({ where: { executorId: world.executorId } }), 1, 'one alert per row')

    const status = FolderSyncStatusResponseSchema.parse(
      await readFolderSyncStatus(prisma, world.owner, world.executorId))
    assert.equal(status.conflicts?.items.length, 1)
    const admin = await readFolderSyncStatus(prisma, world.colleague, world.executorId)
    assert.equal(admin.canManage, false)
    assert.equal(admin.conflicts, null, 'an administrator never sees file names')

    // The person's choice relayed with the occurredAt they saw; a stale one is refused.
    const id = rows[0]!.id
    await assert.rejects(resolveFolderSyncConflict(prisma, world.owner, world.executorId, id, {
      resolution: 'keep_mine', expectedOccurredAt: '2026-11-03T09:00:00.000Z',
    }), (error: unknown) => error instanceof FolderSyncError && error.code === 'EXECUTOR_FOLDER_SYNC_STATE_INVALID')
    await resolveFolderSyncConflict(prisma, world.owner, world.executorId, id, {
      resolution: 'keep_mine', expectedOccurredAt: first.occurredAt,
    })
    const relayed = await report(prisma, world)
    assert.deepEqual(relayed.response.instructions.resolveConflicts, [{
      clientConflictId: first.clientConflictId, resolution: 'keep_mine', expectedOccurredAt: first.occurredAt,
    }])
    // The daemon met drift and re-reports the row: it is open again.
    await report(prisma, world, { conflicts: [{ ...first, occurredAt: '2026-11-03T11:00:00.000Z' }] })
    const reopened = await prisma.executorFolderSyncConflict.findUniqueOrThrow({ where: { id } })
    assert.equal(reopened.state, 'open')
    assert.equal(reopened.resolution, null)
    await report(prisma, world, { resolved: [{ clientConflictId: first.clientConflictId, resolution: 'keep_nessie' }] })
    assert.equal((await prisma.executorFolderSyncConflict.findUniqueOrThrow({ where: { id } })).state, 'resolved')
    assert.equal(await prisma.userAlert.count({ where: { executorId: world.executorId } }), 1)
    const computers = await listFolderSyncComputers(prisma, world.owner)
    assert.deepEqual(computers.computers.map((computer) => [computer.executorId, computer.openConflicts]),
      [[world.executorId, 0]])
  } finally {
    await world.teardown()
    await prisma.$disconnect()
  }
})

dbTest('health follows the report with one alert per transition; held deletes are relayed for their batch', async () => {
  const prisma = syncPrisma()
  const world = await seedSyncWorld(prisma)
  try {
    await goLive(prisma, world)
    await report(prisma, world, { state: 'root_missing' })
    await report(prisma, world, { state: 'root_missing' })
    let row = await prisma.executorFolderSync.findUniqueOrThrow({ where: { executorId: world.executorId } })
    assert.equal(row.healthReason, 'root_missing')
    assert.equal(await prisma.userAlert.count({ where: { executorId: world.executorId } }), 1)
    await report(prisma, world, { state: 'up_to_date' })
    row = await prisma.executorFolderSync.findUniqueOrThrow({ where: { executorId: world.executorId } })
    assert.equal(row.healthReason, null)
    await report(prisma, world, { state: 'root_missing' })
    assert.equal(await prisma.userAlert.count({ where: { executorId: world.executorId } }), 2, 'a new transition rings again')

    const batchId = randomUUID()
    const heldDeletes = { batchId, count: 12, sample: ['Specs/a.md'], reason: 'mass_delete' }
    await report(prisma, world, { state: 'needs_attention', heldDeletes })
    await assert.rejects(decideFolderSyncHeldDeletes(prisma, world.owner, world.executorId,
      { batchId: randomUUID(), decision: 'confirm' }),
    (error: unknown) => error instanceof FolderSyncError && error.code === 'EXECUTOR_FOLDER_SYNC_HELD_DELETES_CHANGED')
    await decideFolderSyncHeldDeletes(prisma, world.owner, world.executorId, { batchId, decision: 'restore' })
    const relayed = await report(prisma, world, { state: 'needs_attention', heldDeletes })
    assert.deepEqual(relayed.response.instructions.heldDeletes, { batchId, decision: 'restore' })
    const done = await report(prisma, world, { state: 'up_to_date' })
    assert.equal(done.response.instructions.heldDeletes, null)
    row = await prisma.executorFolderSync.findUniqueOrThrow({ where: { executorId: world.executorId } })
    assert.equal(row.heldDeletesBatchId, null, 'a decision is spent once its batch is gone')
  } finally {
    await world.teardown()
    await prisma.$disconnect()
  }
})

const DAY_MS = 24 * 60 * 60 * 1000

test('the journal keeps every row the archived-bytes purge still waits on, by a day', () => {
  for (const now of [new Date('2026-11-04T00:00:00.000Z'), new Date('2027-02-28T23:59:59.999Z')]) {
    assert.equal(
      folderSyncArchivedBytesCutoff(now).getTime() - knowledgeChangeRetentionCutoff(now).getTime(),
      FOLDER_SYNC_JOURNAL_RETENTION_MARGIN_DAYS * DAY_MS,
    )
  }
  assert.ok(FOLDER_SYNC_JOURNAL_RETENTION_MARGIN_DAYS >= 1)
  assert.equal(FOLDER_SYNC_RETENTION_DAYS.journal,
    FOLDER_SYNC_RETENTION_DAYS.archivedBytes + FOLDER_SYNC_JOURNAL_RETENTION_MARGIN_DAYS)
})

dbTest('an archive whose archivedAt lands after its journal row is purged on a later tick, not lost', async () => {
  const prisma = syncPrisma()
  const world = await seedSyncWorld(prisma)
  try {
    await goLive(prisma, world)
    const { attachment } = await world.fileService.store({
      attribution: { organizationId: world.organizationId, actorId: world.ownerId, userId: world.ownerId },
      organizationId: world.organizationId, uploaderId: world.ownerId, filename: 'late.pdf',
      mime: 'application/pdf', body: Readable.from([Buffer.from('pdf')]),
    })
    const file = await world.page(world.spaces.project.id, { kind: 'file', title: 'late.pdf', attachmentId: attachment.id })
    await archiveFolderSyncPage(prisma, world.deps, file.id, world.signed('archive', {
      operationKey: randomUUID(), pageId: file.id, baseRevision: file.revision, descendantCount: 0,
      heldDeleteBatchId: null,
    }) as never)
    const row = await prisma.knowledgeChangeJournal.findFirstOrThrow({
      where: { organizationId: world.organizationId, pageId: file.id, kind: 'page_archived' },
    })
    // The application clock read after the row's timestamp; an hour stands in
    // for any skew inside the margin.
    const archivedAt = new Date(row.createdAt.getTime() + 60 * 60 * 1000)
    await prisma.knowledgePage.update({ where: { id: file.id }, data: { archivedAt } })

    // The tick whose bytes cutoff falls between the two: the row is old
    // enough to be found, the page not old enough to purge.
    const tick = new Date(archivedAt.getTime() + FOLDER_SYNC_RETENTION_DAYS.archivedBytes * DAY_MS)
    assert.ok(row.createdAt < folderSyncArchivedBytesCutoff(tick))
    assert.equal(await purgeArchivedFolderSyncBytes(prisma, world.fileService, tick), 0)
    // The prune that follows in the same tick keeps the row.
    assert.ok(row.createdAt >= knowledgeChangeRetentionCutoff(tick), 'the journal prune would not take it')

    const next = new Date(tick.getTime() + 15 * 60 * 1000)
    assert.ok(row.createdAt >= knowledgeChangeRetentionCutoff(next))
    assert.equal(await purgeArchivedFolderSyncBytes(prisma, world.fileService, next), 1)
    assert.equal(await prisma.attachment.findUnique({ where: { id: attachment.id } }), null)
  } finally {
    await world.teardown()
    await prisma.$disconnect()
  }
})

dbTest('folder sync reclaims a document drawer even without a version attachment or retained journal row', async () => {
  const prisma = syncPrisma()
  const world = await seedSyncWorld(prisma)
  try {
    await goLive(prisma, world)
    const page = await world.page(world.spaces.project.id, { kind: 'document', title: 'Notes', body: '<p>Draft</p>' })
    const { attachment } = await world.fileService.store({
      attribution: { organizationId: world.organizationId, actorId: world.ownerId }, uploaderId: world.ownerId,
      organizationId: world.organizationId, knowledgePageId: page.id, filename: 'drawing.pdf',
      mime: 'application/pdf', body: Readable.from([Buffer.from('drawing')]),
    })
    await archiveFolderSyncPage(prisma, world.deps, page.id, world.signed('archive', {
      operationKey: randomUUID(), pageId: page.id, baseRevision: page.revision, descendantCount: 0,
      heldDeleteBatchId: null,
    }) as never)
    const receipt = await prisma.operationReceipt.findFirstOrThrow({
      where: { scopeKind: 'knowledge_archive_file_cleanup', scopeId: page.id },
    })
    // The previous writer committed this exact archive and journal, without a cleanup row.
    await prisma.operationReceipt.deleteMany({
      where: { scopeKind: 'knowledge_archive_file_cleanup', scopeId: page.id, operationKey: receipt.operationKey },
    })
    assert.equal(await purgeArchivedFolderSyncBytes(prisma, world.fileService), 0)
    assert.equal(await prisma.operationReceipt.count({
      where: { scopeKind: 'knowledge_archive_file_cleanup', scopeId: page.id, operationKey: receipt.operationKey },
    }), 1)
    await prisma.knowledgeChangeJournal.deleteMany({ where: { organizationId: world.organizationId, pageId: page.id } })
    assert.equal(await purgeArchivedFolderSyncBytes(prisma, world.fileService), 0)
    assert.equal(await purgeArchivedFolderSyncBytes(prisma, world.fileService, new Date(Date.now() + 31 * DAY_MS)), 1)
    assert.equal(await prisma.attachment.count({ where: { id: attachment.id } }), 0)
  } finally {
    await world.teardown()
    await prisma.$disconnect()
  }
})

dbTest('sync-archived bytes are purged after 30 days, receipts after 7, and nothing earlier', async () => {
  const prisma = syncPrisma()
  const world = await seedSyncWorld(prisma)
  try {
    await goLive(prisma, world)
    const { attachment } = await world.fileService.store({
      attribution: { organizationId: world.organizationId, actorId: world.ownerId, userId: world.ownerId },
      organizationId: world.organizationId, uploaderId: world.ownerId, filename: 'spec.pdf',
      mime: 'application/pdf', body: Readable.from([Buffer.from('pdf')]),
    })
    const file = await world.page(world.spaces.project.id, { kind: 'file', title: 'spec.pdf', attachmentId: attachment.id })
    await archiveFolderSyncPage(prisma, world.deps, file.id, world.signed('archive', {
      operationKey: randomUUID(), pageId: file.id, baseRevision: file.revision, descendantCount: 0,
      heldDeleteBatchId: null,
    }) as never)
    assert.equal(await purgeArchivedFolderSyncBytes(prisma, world.fileService), 0, 'kept inside the window')
    assert.ok(await prisma.attachment.findUnique({ where: { id: attachment.id } }))
    const later = new Date(Date.now() + 31 * 24 * 60 * 60 * 1000)
    assert.equal(await purgeArchivedFolderSyncBytes(prisma, world.fileService, later), 1)
    assert.equal(await prisma.attachment.findUnique({ where: { id: attachment.id } }), null)

    assert.equal(await prisma.operationReceipt.count({ where: { scopeKind: 'executor_folder_sync', scopeId: world.executorId } }), 1)
    await pruneFolderSyncReceipts(prisma)
    assert.equal(await prisma.operationReceipt.count({ where: { scopeKind: 'executor_folder_sync', scopeId: world.executorId } }), 1)
    await pruneFolderSyncReceipts(prisma, new Date(Date.now() + 8 * 24 * 60 * 60 * 1000))
    assert.equal(await prisma.operationReceipt.count({ where: { scopeKind: 'executor_folder_sync', scopeId: world.executorId } }), 0)
  } finally {
    await world.teardown()
    await prisma.$disconnect()
  }
})
