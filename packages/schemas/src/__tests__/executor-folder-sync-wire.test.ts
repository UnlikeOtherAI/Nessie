import assert from 'node:assert/strict'
import test from 'node:test'

import {
  ExecutorDaemonHeartbeatWithFolderSyncRequestSchema,
  FOLDER_SYNC_MAX_FILE_BYTES,
  FOLDER_SYNC_MAX_PARTS,
  FOLDER_SYNC_OPERATIONS,
  FOLDER_SYNC_PART_BYTES,
  FolderSyncArchiveRequestSchema,
  FolderSyncByteEnvelopeSchema,
  FolderSyncChangesRequestSchema,
  FolderSyncChangesResponseSchema,
  FolderSyncConsoleCommandResultSchema,
  FolderSyncConsoleCommandSchema,
  FolderSyncConsoleStateSchema,
  FolderSyncCreatePageRequestSchema,
  FolderSyncDescriptionSchema,
  FolderSyncHandshakeRequestSchema,
  FolderSyncHandshakeResponseSchema,
  FolderSyncMoveRequestSchema,
  FolderSyncReportRequestSchema,
  FolderSyncReportResponseSchema,
  FolderSyncSnapshotResponseSchema,
  FolderSyncStatusResponseSchema,
  FolderSyncUploadBeginRequestSchema,
  FolderSyncVerifyReportSchema,
  FolderSyncWriteDocumentRequestSchema,
  canonicalExecutorPayload,
  folderSyncDownloadEtag,
  folderSyncPartByteLength,
  folderSyncPartCount,
} from '../index.js'
import {
  conflictReport,
  counts,
  filePage,
  hash,
  heldDeletes,
  ids,
  roundTrips,
  signed,
} from './executor-folder-sync-fixtures.js'

test('the signed payload is the body without its signature, and binds the operation', () => {
  const body = {
    ...signed('archive'), pageId: ids.page, baseRevision: 3, descendantCount: 0,
    descendantHash: hash('a'), heldDeleteBatchId: null,
  }
  roundTrips(FolderSyncArchiveRequestSchema, body)
  const payload: Record<string, unknown> = { ...body }
  delete payload.signature
  const signedText = canonicalExecutorPayload('nessie.executor.daemon.sync.v1', payload)
  assert.match(signedText, /^nessie\.executor\.daemon\.sync\.v1\n\{.*"operation":"archive"/)
  assert.doesNotMatch(signedText, /signature/)
  // A body signed for one operation does not parse as another.
  assert.equal(FolderSyncMoveRequestSchema.safeParse(body).success, false)
  assert.equal(FolderSyncArchiveRequestSchema.safeParse({ ...body, signature: undefined }).success, false)
  assert.equal(new Set(FOLDER_SYNC_OPERATIONS).size, FOLDER_SYNC_OPERATIONS.length)
})

test('handshake asks with a basename and is answered with fixed limits', () => {
  const request = { ...signed('handshake'), requested: { rootLabel: 'Nessie', includeSensitive: true } }
  roundTrips(FolderSyncHandshakeRequestSchema, request)
  assert.equal(FolderSyncHandshakeRequestSchema.safeParse({
    ...request, requested: { rootLabel: 'C:\\Users\\me\\Documents\\Nessie', includeSensitive: true },
  }).success, false)

  const answer = {
    status: 'requested',
    teamLabel: 'UnlikeOtherAI',
    computerLabel: 'Ondrej PC',
    includeSensitive: false,
    manageUrl: 'https://unlikeotherai.nessie.works/team/computers/x?tab=sync',
    limits: {
      maxUploadBytes: FOLDER_SYNC_MAX_FILE_BYTES,
      partBytes: FOLDER_SYNC_PART_BYTES,
      markdownMaxBytes: 5 * 1024 * 1024,
    },
    retentionFloorSeq: '0',
  }
  roundTrips(FolderSyncHandshakeResponseSchema, answer)
  assert.equal(FolderSyncHandshakeResponseSchema.safeParse({
    ...answer, limits: { ...answer.limits, partBytes: 4 * 1024 * 1024 },
  }).success, false)
  assert.equal(FolderSyncHandshakeResponseSchema.safeParse({ ...answer, status: 'confirmed' }).success, false)
  // The computer's own label names conflicted copies; it is never optional.
  const unnamed: Record<string, unknown> = { ...answer }
  delete unnamed.computerLabel
  assert.equal(FolderSyncHandshakeResponseSchema.safeParse(unnamed).success, false)
})

test('a snapshot page carries the cursors read before it began', () => {
  const page = {
    spaces: [{ id: ids.space, name: 'Engineering', personal: false, sensitivity: 'normal', writable: true }],
    excludedSpaces: [{ spaceId: ids.parent, reason: 'restricted_space' }],
    pages: [filePage],
    cursors: { [ids.space]: '1041' },
    nextCursor: 'opaque',
  }
  roundTrips(FolderSyncSnapshotResponseSchema, page)
  assert.equal(FolderSyncSnapshotResponseSchema.safeParse({ ...page, cursors: undefined }).success, false)
  assert.equal(FolderSyncSnapshotResponseSchema.safeParse({
    ...page, excludedSpaces: [{ spaceId: ids.parent, reason: 'link' }],
  }).success, false)
})

test('changes describe every page their rows name', () => {
  roundTrips(FolderSyncChangesRequestSchema, { ...signed('changes'), cursors: { [ids.space]: '1041' }, wait: true })
  const row = {
    seq: '1042', spaceId: ids.space, pageId: ids.page, kind: 'version_created', versionId: ids.version,
    revision: 5, parentPageId: ids.parent, title: null, actorExecutorId: null, createdAt: '2026-11-03T10:00:00.000Z',
  }
  const answer = {
    changes: [row], pages: [{ ...filePage, revision: 5 }], gonePageIds: [], cursors: { [ids.space]: '1042' },
    hasMore: false, spacesChanged: false, cursorExpired: [],
  }
  roundTrips(FolderSyncChangesResponseSchema, answer)
  roundTrips(FolderSyncChangesResponseSchema, { ...answer, pages: [], gonePageIds: [ids.page] })
  assert.equal(FolderSyncChangesResponseSchema.safeParse({ ...answer, pages: [] }).success, false)
  assert.equal(FolderSyncChangesResponseSchema.safeParse({ ...answer, gonePageIds: [ids.page] }).success, false)
})

test('a created page is a folder or a document, never a file', () => {
  const base = { ...signed('create_page'), pageKey: ids.key, spaceId: ids.space, parentPageId: null, title: 'Notes' }
  roundTrips(FolderSyncCreatePageRequestSchema, { ...base, kind: 'folder' })
  roundTrips(FolderSyncCreatePageRequestSchema, { ...base, kind: 'document', markdown: '# Notes\n' })
  assert.equal(FolderSyncCreatePageRequestSchema.safeParse({ ...base, kind: 'folder', markdown: '' }).success, false)
  assert.equal(FolderSyncCreatePageRequestSchema.safeParse({ ...base, kind: 'document' }).success, false)
  assert.equal(FolderSyncCreatePageRequestSchema.safeParse({ ...base, kind: 'file' }).success, false)
})

test('a document write is conditional on its base', () => {
  const body = {
    ...signed('write_document'), pageId: ids.page, baseRevision: 4, baseVersionId: ids.version,
    markdown: 'Hello\n', changeComment: 'Synced from Minis',
  }
  roundTrips(FolderSyncWriteDocumentRequestSchema, body)
  roundTrips(FolderSyncWriteDocumentRequestSchema, { ...body, baseVersionId: null })
  assert.equal(FolderSyncWriteDocumentRequestSchema.safeParse({ ...body, baseRevision: undefined }).success, false)
  assert.equal(FolderSyncWriteDocumentRequestSchema.safeParse({ ...body, changeComment: '' }).success, false)
})

test('parts are 8 MiB and an empty file is one empty part', () => {
  const part = FOLDER_SYNC_PART_BYTES
  for (const size of [0, 1, part - 1, part, part + 1, 3 * part - 5]) {
    const count = folderSyncPartCount(size)
    let total = 0
    for (let part = 1; part <= count; part += 1) total += folderSyncPartByteLength(size, part)
    assert.equal(total, size, `size ${size}`)
  }
  assert.equal(folderSyncPartCount(0), 1)
  assert.equal(folderSyncPartCount(FOLDER_SYNC_MAX_FILE_BYTES), FOLDER_SYNC_MAX_PARTS)
  assert.throws(() => folderSyncPartByteLength(10, 2), RangeError)
  assert.throws(() => folderSyncPartByteLength(10, 0), RangeError)
})

test('an upload names its intent and the exact part count of its size', () => {
  const body = {
    ...signed('upload_begin'), sessionKey: ids.key, filename: 'scan.pdf', mime: 'application/pdf',
    byteLength: FOLDER_SYNC_PART_BYTES + 1, digest: hash('b'), partCount: 2,
    intent: { kind: 'new_page', pageKey: ids.key, spaceId: ids.space, parentPageId: ids.parent, title: 'scan.pdf' },
  }
  roundTrips(FolderSyncUploadBeginRequestSchema, body)
  roundTrips(FolderSyncUploadBeginRequestSchema, {
    ...body, byteLength: 0, partCount: 1,
    intent: { kind: 'new_version', pageId: ids.page, baseRevision: 2, baseVersionId: ids.version, changeComment: 'Synced' },
  })
  assert.equal(FolderSyncUploadBeginRequestSchema.safeParse({ ...body, partCount: 1 }).success, false)
  assert.equal(FolderSyncUploadBeginRequestSchema.safeParse({
    ...body, byteLength: FOLDER_SYNC_MAX_FILE_BYTES + 1, partCount: folderSyncPartCount(FOLDER_SYNC_MAX_FILE_BYTES + 1),
  }).success, false)
  assert.equal(FolderSyncUploadBeginRequestSchema.safeParse({
    ...body, intent: { ...body.intent, kind: 'new_version' },
  }).success, false)
})

test('the byte routes carry their envelope in a header', () => {
  // The signature rides in its own header, so the envelope has none.
  const envelope = { connectionEpoch: '7', executorId: ids.executor, observedAt: '2026-11-03T10:00:00.000Z' }
  const download = { ...envelope, operation: 'download', pageId: ids.page, versionId: ids.version }
  roundTrips(FolderSyncByteEnvelopeSchema, download)
  const part = {
    ...envelope, operation: 'upload_part', uploadId: ids.upload, partNumber: 1, byteLength: 10, digest: hash('c'),
  }
  roundTrips(FolderSyncByteEnvelopeSchema, part)
  assert.equal(FolderSyncByteEnvelopeSchema.safeParse({ ...part, partNumber: 0 }).success, false)
  const oversized = { ...part, byteLength: FOLDER_SYNC_PART_BYTES + 1 }
  assert.equal(FolderSyncByteEnvelopeSchema.safeParse(oversized).success, false)
  assert.equal(FolderSyncByteEnvelopeSchema.safeParse({ ...download, operation: 'archive' }).success, false)
  assert.equal(FolderSyncByteEnvelopeSchema.safeParse({ ...download, signature: 's'.repeat(86) }).success, false)
  assert.equal(folderSyncDownloadEtag(ids.version, hash('a')), `"${ids.version}-${hash('a')}"`)
})

test('a report carries rows and is answered with the person\'s decisions', () => {
  const report = {
    ...signed('report'), state: 'needs_attention', counts, lastReconcileAt: '2026-11-03T10:10:00.000Z',
    heldDeletes, conflicts: [conflictReport], resolved: [{ clientConflictId: ids.conflict, resolution: 'dismiss' }],
  }
  roundTrips(FolderSyncReportRequestSchema, report)
  assert.equal(FolderSyncReportRequestSchema.safeParse({ ...report, state: 'done' }).success, false)
  assert.equal(FolderSyncReportRequestSchema.safeParse({
    ...report, heldDeletes: { ...heldDeletes, sample: Array.from({ length: 21 }, (_, i) => `a/${i}.md`) },
  }).success, false)

  const answer = {
    status: 'live',
    instructions: {
      heldDeletes: { batchId: ids.batch, decision: 'restore' },
      resolveConflicts: [{ clientConflictId: ids.conflict, resolution: 'keep_mine' }],
    },
  }
  roundTrips(FolderSyncReportResponseSchema, answer)
  assert.equal(FolderSyncReportResponseSchema.safeParse({
    ...answer,
    instructions: {
      ...answer.instructions,
      resolveConflicts: [{ clientConflictId: ids.conflict, resolution: 'dismiss' }],
    },
  }).success, false)
})

test('the heartbeat may carry the sync summary and nothing else new', () => {
  const heartbeat = {
    connectionEpoch: '7', executorId: ids.executor, observedAt: '2026-11-03T10:00:00.000Z', signature: 's'.repeat(86),
  }
  roundTrips(ExecutorDaemonHeartbeatWithFolderSyncRequestSchema, heartbeat)
  const summary = {
    requested: true, state: 'syncing', pending: 3, openConflicts: 1, heldDeletes: 0, lastReconcileAt: null,
  }
  roundTrips(ExecutorDaemonHeartbeatWithFolderSyncRequestSchema, { ...heartbeat, folderSync: summary })
  assert.equal(ExecutorDaemonHeartbeatWithFolderSyncRequestSchema.safeParse({
    ...heartbeat, folderSync: { ...summary, root: 'C:\\Users\\me' },
  }).success, false)
  assert.equal(ExecutorDaemonHeartbeatWithFolderSyncRequestSchema.safeParse({ ...heartbeat, other: 1 }).success, false)
})

test('only the owner\'s status shows file names', () => {
  const owner = {
    executorId: ids.executor, status: 'live', rootLabel: 'Nessie', includeSensitive: true,
    confirmedAt: '2026-11-03T09:00:00.000Z', lastReportAt: '2026-11-03T10:10:00.000Z',
    report: { state: 'up_to_date', counts, lastReconcileAt: '2026-11-03T10:10:00.000Z' },
    health: null, canManage: true, canDisable: true,
    conflicts: { items: [], nextCursor: null }, heldDeletes,
  }
  roundTrips(FolderSyncStatusResponseSchema, owner)
  const admin = { ...owner, canManage: false, conflicts: null, heldDeletes: null }
  roundTrips(FolderSyncStatusResponseSchema, admin)
  assert.equal(FolderSyncStatusResponseSchema.safeParse({ ...admin, heldDeletes }).success, false)
  assert.equal(FolderSyncStatusResponseSchema.safeParse({
    ...owner, report: { ...owner.report, heldDeletes },
  }).success, false)
  roundTrips(FolderSyncStatusResponseSchema, {
    ...admin, status: 'not_private', rootLabel: null, includeSensitive: null, confirmedAt: null,
    lastReportAt: null, report: null, canDisable: false,
  })
})

test('the console reads one state and sends commands on stdin', () => {
  const state = {
    executorId: ids.executor, teamLabel: 'UnlikeOtherAI', enabled: true, paused: false,
    root: 'C:\\Users\\ondre\\Documents\\Nessie', defaultRoot: 'C:\\Users\\ondre\\Documents\\Nessie',
    trashPath: 'C:\\Users\\ondre\\.local\\state\\nessie-executor\\x\\folder-sync\\trash',
    state: 'up_to_date', serverStatus: 'live', manageUrl: 'https://nessie.works/x', counts,
    activity: { uploading: 0, downloading: 0 }, lastReconcileAt: null,
    conflicts: [conflictReport], heldDeletes: null,
    notSynced: [{ relPath: null, spaceId: ids.space, reason: 'restricted_space' }],
  }
  roundTrips(FolderSyncConsoleStateSchema, state)
  roundTrips(FolderSyncDescriptionSchema, { enabled: true, root: state.root, state: 'syncing', counts })
  assert.equal(FolderSyncConsoleStateSchema.safeParse({ ...state, state: 'Up to date' }).success, false)

  roundTrips(FolderSyncConsoleCommandSchema, { command: 'configure', root: state.root, enabled: true, acceptExistingFiles: false })
  roundTrips(FolderSyncConsoleCommandSchema, { command: 'pause', paused: true })
  roundTrips(FolderSyncConsoleCommandSchema, { command: 'resolve', clientConflictId: ids.conflict, resolution: 'keep_nessie' })
  roundTrips(FolderSyncConsoleCommandSchema, { command: 'held_deletes', batchId: ids.batch, decision: 'confirm' })
  assert.equal(FolderSyncConsoleCommandSchema.safeParse({ command: 'delete_everything' }).success, false)

  roundTrips(FolderSyncConsoleCommandResultSchema, { outcome: 'applied', state })
  roundTrips(FolderSyncConsoleCommandResultSchema, { outcome: 'confirm_existing_files', fileCount: 12 })
  roundTrips(FolderSyncConsoleCommandResultSchema, { outcome: 'refused', reason: 'root_overlaps_workspace_folder' })
  assert.equal(FolderSyncConsoleCommandResultSchema.safeParse({ outcome: 'refused', reason: 'nope' }).success, false)
})

test('verify lists what is missing, mismatched, extra and deliberately skipped', () => {
  const report = {
    expected: 3, present: 2, missing: ['Engineering/a.md'],
    mismatched: [{ relPath: 'Engineering/b.pdf', expected: hash('a'), actual: hash('b') }],
    extra: [], skipped: [{ relPath: 'Engineering/link', spaceId: null, reason: 'link' }],
  }
  roundTrips(FolderSyncVerifyReportSchema, report)
  assert.equal(FolderSyncVerifyReportSchema.safeParse({ ...report, missing: ['/abs'] }).success, false)
})
