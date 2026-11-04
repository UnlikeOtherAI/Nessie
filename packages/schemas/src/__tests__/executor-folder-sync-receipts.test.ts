import assert from 'node:assert/strict'
import test from 'node:test'

import {
  ConflictReportSchema,
  EXECUTOR_FOLDER_SYNC_ERROR_CODES,
  EXECUTOR_FOLDER_SYNC_RETRYABLE_ERROR_CODES,
  FOLDER_SYNC_CASE_REASONS,
  FOLDER_SYNC_CONFLICT_ERROR_REASONS,
  FOLDER_SYNC_WRITE_OUTCOMES,
  FolderSyncArchiveRequestSchema,
  FolderSyncConflictErrorDetailsSchema,
  FolderSyncConflictRowSchema,
  FolderSyncEntryStateSchema,
  FolderSyncMoveRequestSchema,
  FolderSyncPageResponseSchema,
  FolderSyncReportResponseSchema,
  FolderSyncResolveConflictRequestSchema,
  FolderSyncUploadBeginRequestSchema,
  FolderSyncWriteDocumentRequestSchema,
  folderSyncCountsAreSettled,
} from '../index.js'
import {
  conflictReport,
  counts,
  filePage,
  hash,
  ids,
  roundTrips,
  signed,
  staleBodies,
} from './executor-folder-sync-fixtures.js'

/** Operation receipts, write outcomes, the archive guard and guarded resolution. */

test('every receipted write carries an operation key, and bodies from before it still parse', () => {
  const { writeDocument, archive, newVersionIntent } = staleBodies
  roundTrips(FolderSyncWriteDocumentRequestSchema, writeDocument)
  roundTrips(FolderSyncWriteDocumentRequestSchema, { ...writeDocument, operationKey: ids.operation })
  assert.equal(FolderSyncWriteDocumentRequestSchema.safeParse({ ...writeDocument, operationKey: 'k1' }).success, false)

  // An archive without the descendants its plan saw no longer parses: it could reach pages no mirror showed.
  assert.equal(FolderSyncArchiveRequestSchema.safeParse(archive).success, false)
  roundTrips(FolderSyncArchiveRequestSchema, { ...archive, descendantCount: 0 })
  roundTrips(FolderSyncArchiveRequestSchema, { ...archive, operationKey: ids.operation, descendantCount: 0 })
  const badKey = { ...archive, descendantCount: 0, operationKey: 7 }
  assert.equal(FolderSyncArchiveRequestSchema.safeParse(badKey).success, false)

  const upload = {
    ...signed('upload_begin'), sessionKey: ids.key, filename: 'scan.pdf', mime: 'application/pdf',
    byteLength: 10, digest: hash('b'), partCount: 1, intent: newVersionIntent,
  }
  roundTrips(FolderSyncUploadBeginRequestSchema, upload)
  roundTrips(FolderSyncUploadBeginRequestSchema, {
    ...upload, intent: { ...newVersionIntent, operationKey: ids.operation },
  })
  assert.equal(FolderSyncUploadBeginRequestSchema.safeParse({
    ...upload, intent: { ...newVersionIntent, operationKey: '' },
  }).success, false)
  // A new page is keyed by its pageKey receipt, not an operation key.
  assert.equal(FolderSyncUploadBeginRequestSchema.safeParse({
    ...upload,
    intent: {
      kind: 'new_page', pageKey: ids.key, spaceId: ids.space, parentPageId: null, title: 'scan.pdf',
      operationKey: ids.operation,
    },
  }).success, false)
})

test('a move always names its operation', () => {
  const move = {
    ...signed('move'), operationKey: ids.operation, pageId: ids.page, baseRevision: 4, spaceId: ids.space,
    parentPageId: null, title: 'Plan',
  }
  roundTrips(FolderSyncMoveRequestSchema, move)
  assert.equal(FolderSyncMoveRequestSchema.safeParse({ ...move, operationKey: undefined }).success, false)
  assert.equal(FolderSyncMoveRequestSchema.safeParse({ ...move, operationKey: 'not-a-uuid' }).success, false)
})

test('an archive names the descendants its plan saw', () => {
  const archive = { ...staleBodies.archive, operationKey: ids.operation, descendantCount: 12 }
  roundTrips(FolderSyncArchiveRequestSchema, archive)
  assert.equal(FolderSyncArchiveRequestSchema.safeParse({ ...archive, descendantHash: undefined }).success, false)
  for (const descendantCount of [-1, 1.5, '3', null]) {
    const parsed = FolderSyncArchiveRequestSchema.safeParse({ ...archive, descendantCount })
    assert.equal(parsed.success, false, String(descendantCount))
  }
})

test('a write answers one of four outcomes with the page as it now is', () => {
  assert.deepEqual([...FOLDER_SYNC_WRITE_OUTCOMES], ['written', 'already_current', 'remote_only', 'created'])
  for (const outcome of FOLDER_SYNC_WRITE_OUTCOMES) {
    roundTrips(FolderSyncPageResponseSchema, { outcome, page: filePage })
  }
  assert.equal(FolderSyncPageResponseSchema.safeParse({ page: filePage }).success, false)
  for (const outcome of ['merged', 'conflict', 'Written', '']) {
    assert.equal(FolderSyncPageResponseSchema.safeParse({ outcome, page: filePage }).success, false, outcome)
  }
})

test('a lost base says why', () => {
  assert.deepEqual(
    [...FOLDER_SYNC_CONFLICT_ERROR_REASONS],
    ['base_unknown', 'head_changed', 'lifecycle_changed', 'subtree_changed'],
  )
  for (const reason of FOLDER_SYNC_CONFLICT_ERROR_REASONS) {
    roundTrips(FolderSyncConflictErrorDetailsSchema, { page: filePage, reason })
  }
  assert.equal(FolderSyncConflictErrorDetailsSchema.safeParse({ page: filePage }).success, false)
  assert.equal(FolderSyncConflictErrorDetailsSchema.safeParse({ page: filePage, reason: 'base_unavailable' }).success, false)
})

test('a reused operation key for another request is its own non-retryable code', () => {
  const code = EXECUTOR_FOLDER_SYNC_ERROR_CODES.OPERATION_MISMATCH
  assert.equal(code, 'EXECUTOR_FOLDER_SYNC_OPERATION_MISMATCH')
  assert.equal(EXECUTOR_FOLDER_SYNC_RETRYABLE_ERROR_CODES.includes(code), false)
})

test('a conflict row names the head and copy it was decided against', () => {
  const guarded = {
    ...conflictReport,
    headVersionId: ids.version,
    copy: { ...conflictReport.copy, contentHash: hash('d') },
  }
  roundTrips(ConflictReportSchema, guarded)
  roundTrips(ConflictReportSchema, { ...guarded, headVersionId: null })
  // A row reported before the guard existed still parses.
  roundTrips(ConflictReportSchema, conflictReport)
  assert.equal(ConflictReportSchema.safeParse({ ...guarded, headVersionId: 'v1' }).success, false)
  assert.equal(ConflictReportSchema.safeParse({
    ...guarded, copy: { ...guarded.copy, contentHash: 'd'.repeat(64) },
  }).success, false)
  assert.equal(ConflictReportSchema.safeParse({
    ...guarded, copy: { ...guarded.copy, contentHash: null },
  }).success, false)

  const row = {
    id: ids.batch, clientConflictId: ids.conflict, kind: 'conflicted_copy', reason: 'edited_on_both_sides',
    state: 'open', relPath: conflictReport.relPath, pageId: ids.page, copy: guarded.copy,
    occurredAt: conflictReport.occurredAt, createdAt: conflictReport.occurredAt, resolvedAt: null, resolution: null,
  }
  roundTrips(FolderSyncConflictRowSchema, row)
})

test('a resolution names the row version the person saw', () => {
  const request = { resolution: 'keep_mine', expectedOccurredAt: conflictReport.occurredAt }
  roundTrips(FolderSyncResolveConflictRequestSchema, request)
  roundTrips(FolderSyncResolveConflictRequestSchema, { ...request, resolution: 'dismiss' })
  assert.equal(FolderSyncResolveConflictRequestSchema.safeParse({ resolution: 'keep_mine' }).success, false)
  for (const expectedOccurredAt of ['yesterday', '', '2026-11-03']) {
    const parsed = FolderSyncResolveConflictRequestSchema.safeParse({ ...request, expectedOccurredAt })
    assert.equal(parsed.success, false, expectedOccurredAt)
  }

  const answer = (instruction: Record<string, unknown>) => ({
    status: 'live', instructions: { heldDeletes: null, resolveConflicts: [instruction] },
  })
  const { expectedOccurredAt } = request
  roundTrips(FolderSyncReportResponseSchema, answer({ ...staleBodies.resolveInstruction, expectedOccurredAt }))
  roundTrips(FolderSyncReportResponseSchema, answer(staleBodies.resolveInstruction))
  assert.equal(FolderSyncReportResponseSchema.safeParse(answer({
    ...staleBodies.resolveInstruction, expectedOccurredAt: 'now',
  })).success, false)
})

test('the receipt and guard cases are in the matrix', () => {
  const silent = ['C28', 'C29', 'C30', 'C31', 'C33', 'C34', 'C35', 'C36'] as const
  for (const matrixCase of silent) assert.deepEqual(FOLDER_SYNC_CASE_REASONS[matrixCase], [], matrixCase)
  assert.deepEqual(FOLDER_SYNC_CASE_REASONS.C32, ['edited_on_both_sides'])
})

test('preserved is an entry state, and up to date needs nothing pending or open', () => {
  assert.equal(FolderSyncEntryStateSchema.parse('preserved'), 'preserved')
  const settled = { ...counts, pendingUploads: 0, pendingDownloads: 0, waiting: 0, openConflicts: 0 }
  assert.equal(folderSyncCountsAreSettled(settled), true)
  // Skipped items are shown, but do not unsettle the state.
  assert.equal(folderSyncCountsAreSettled({ ...settled, notSynced: 4 }), true)
  // An entry resting in error holds a change that is in neither place, and a
  // held deletion waits for a person: neither is up to date (the console,
  // tray and menu bar already refuse both).
  for (const field of ['pendingUploads', 'pendingDownloads', 'waiting', 'openConflicts', 'errors', 'heldDeletes'] as const) {
    assert.equal(folderSyncCountsAreSettled({ ...settled, [field]: 1 }), false, field)
  }
})
