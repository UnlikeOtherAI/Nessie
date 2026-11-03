import assert from 'node:assert/strict'
import test from 'node:test'

import {
  ConflictReportSchema,
  EXECUTOR_FOLDER_SYNC_ERROR_CODES,
  EXECUTOR_FOLDER_SYNC_RETRYABLE_ERROR_CODES,
  EXECUTOR_FOLDER_SYNC_SIGNATURE_CONTEXT,
  EXECUTOR_FOLDER_SYNC_SIGNATURE_DOMAIN,
  FOLDER_SYNC_CASE_REASONS,
  FOLDER_SYNC_CONFLICT_REASON_KIND,
  FOLDER_SYNC_CONFLICT_REASONS,
  FOLDER_SYNC_DELETE_BRAKE,
  FOLDER_SYNC_ENGINE_STATES,
  FOLDER_SYNC_ENTRY_STATES,
  FOLDER_SYNC_JOURNAL_KINDS,
  FOLDER_SYNC_MARKDOWN_MAX_BYTES,
  FOLDER_SYNC_MATRIX_CASES,
  FOLDER_SYNC_PART_BYTES,
  FOLDER_SYNC_STABLE_MS,
  FolderSyncConflictReasonSchema,
  FolderSyncCursorsSchema,
  FolderSyncEngineStateSchema,
  FolderSyncEntryStateSchema,
  FolderSyncMarkdownSchema,
  FolderSyncRelPathSchema,
  FolderSyncRootLabelSchema,
  FolderSyncSeqSchema,
  JournalRowSchema,
  SyncPageSchema,
  SyncSpaceSchema,
} from '../index.js'
import { conflictReport, filePage, ids, roundTrips } from './executor-folder-sync-fixtures.js'

test('the signature domain expands to the one sync context', () => {
  assert.equal(EXECUTOR_FOLDER_SYNC_SIGNATURE_DOMAIN, 'sync')
  assert.equal(
    `nessie.executor.daemon.${EXECUTOR_FOLDER_SYNC_SIGNATURE_DOMAIN}.v1`,
    EXECUTOR_FOLDER_SYNC_SIGNATURE_CONTEXT,
  )
})

test('limits are the plan\'s numbers', () => {
  assert.equal(FOLDER_SYNC_PART_BYTES, 8 * 1024 * 1024)
  assert.equal(FOLDER_SYNC_STABLE_MS, 2000)
  assert.deepEqual(FOLDER_SYNC_DELETE_BRAKE, { min: 10, fraction: 0.2 })
  assert.equal(FOLDER_SYNC_MARKDOWN_MAX_BYTES, 5 * 1024 * 1024)
})

test('error codes are unique, prefixed, and the retryable ones are among them', () => {
  const codes = Object.values(EXECUTOR_FOLDER_SYNC_ERROR_CODES)
  assert.equal(new Set(codes).size, codes.length)
  for (const code of codes) assert.match(code, /^EXECUTOR_FOLDER_SYNC_[A-Z_]+$/)
  for (const code of EXECUTOR_FOLDER_SYNC_RETRYABLE_ERROR_CODES) assert.ok(codes.includes(code))
  const requiredCodes = [
    'NOT_CONFIRMED', 'PRIVATE_ONLY', 'CONFLICT', 'REAUTHORIZE', 'CURSOR_EXPIRED', 'OPERATION_MISMATCH',
  ] as const
  for (const required of requiredCodes) {
    assert.equal(EXECUTOR_FOLDER_SYNC_ERROR_CODES[required], `EXECUTOR_FOLDER_SYNC_${required}`)
  }
})

test('state enums are closed', () => {
  assert.equal(new Set(FOLDER_SYNC_ENTRY_STATES).size, 11)
  for (const state of FOLDER_SYNC_ENTRY_STATES) assert.equal(FolderSyncEntryStateSchema.parse(state), state)
  assert.equal(FolderSyncEntryStateSchema.safeParse('done').success, false)
  for (const state of FOLDER_SYNC_ENGINE_STATES) assert.equal(FolderSyncEngineStateSchema.parse(state), state)
  assert.equal(FolderSyncEngineStateSchema.safeParse('Up to date').success, false)
  assert.equal(FolderSyncConflictReasonSchema.safeParse('C1').success, false)
})

test('a relative path names documents and never escapes the team folder', () => {
  for (const path of ['Space', 'Space/Folder/Report.md', 'My Documents/Notes (2).md', 'Ünïcödé/ファイル.txt']) {
    assert.equal(FolderSyncRelPathSchema.safeParse(path).success, true, path)
  }
  for (const path of ['', '/Space', 'Space/', 'a//b', '../x', 'a/../b', 'a/./b', '.', 'a\\b', 'a\0b']) {
    assert.equal(FolderSyncRelPathSchema.safeParse(path).success, false, JSON.stringify(path))
  }
  // 900 bytes is the ceiling, counted in UTF-8, not characters.
  assert.equal(FolderSyncRelPathSchema.safeParse('a'.repeat(900)).success, true)
  assert.equal(FolderSyncRelPathSchema.safeParse('é'.repeat(451)).success, false)
})

test('a root label is a basename', () => {
  assert.equal(FolderSyncRootLabelSchema.safeParse('Nessie').success, true)
  for (const label of ['C:\\Users\\me\\Nessie', '/home/me/Nessie', 'a/b', '']) {
    assert.equal(FolderSyncRootLabelSchema.safeParse(label).success, false, label)
  }
})

test('Markdown is bounded by its UTF-8 size', () => {
  assert.equal(FolderSyncMarkdownSchema.safeParse('').success, true)
  assert.equal(FolderSyncMarkdownSchema.safeParse('a'.repeat(FOLDER_SYNC_MARKDOWN_MAX_BYTES)).success, true)
  assert.equal(FolderSyncMarkdownSchema.safeParse('a'.repeat(FOLDER_SYNC_MARKDOWN_MAX_BYTES + 1)).success, false)
  // Under the cap in characters, over it in bytes.
  const wide = 'é'.repeat(FOLDER_SYNC_MARKDOWN_MAX_BYTES / 2 + 1)
  assert.ok(wide.length < FOLDER_SYNC_MARKDOWN_MAX_BYTES)
  assert.equal(FolderSyncMarkdownSchema.safeParse(wide).success, false)
})

test('sequence numbers and cursors are decimal strings keyed by space', () => {
  for (const seq of ['0', '1', '9223372036854775807']) assert.equal(FolderSyncSeqSchema.safeParse(seq).success, true)
  for (const seq of ['', '01', '-1', '1.5', '12345678901234567890', 1]) {
    assert.equal(FolderSyncSeqSchema.safeParse(seq).success, false, String(seq))
  }
  assert.equal(FolderSyncCursorsSchema.safeParse({ [ids.space]: '42' }).success, true)
  assert.equal(FolderSyncCursorsSchema.safeParse({ 'not-a-space': '42' }).success, false)
})

test('a space carries its mirroring facts only', () => {
  const space = { id: ids.space, name: 'Engineering', personal: false, sensitivity: 'normal', writable: true }
  roundTrips(SyncSpaceSchema, space)
  assert.equal(SyncSpaceSchema.safeParse({ ...space, sensitivity: 'restricted' }).success, false)
  assert.equal(SyncSpaceSchema.safeParse({ ...space, memberUserIds: [] }).success, false)
})

test('every page kind has one consistent shape', () => {
  const documentPage = {
    ...filePage,
    kind: 'document',
    title: 'Plan',
    head: { ...filePage.head, mime: 'text/markdown', extension: 'md' },
  }
  const lossy = { ...documentPage, readOnly: true, readOnlyReason: 'document_formatting', fidelity: 'lossy' }
  const spreadsheet = {
    ...filePage,
    kind: 'spreadsheet',
    head: { ...filePage.head, extension: 'xlsx' },
    readOnly: true,
    readOnlyReason: 'spreadsheet',
    fidelity: 'oneway',
  }
  const folder = { ...filePage, kind: 'folder', head: null }
  const published = { ...documentPage, readOnly: true, readOnlyReason: 'published' }
  const undisclosed = { ...filePage, head: null, notSyncedReason: 'version_not_disclosed' }
  for (const page of [filePage, documentPage, lossy, spreadsheet, folder, published, undisclosed]) {
    roundTrips(SyncPageSchema, page)
  }

  const invalid: Record<string, unknown> = {
    'folder with a head': { ...folder, head: filePage.head },
    'folder not synced': { ...folder, notSyncedReason: 'no_content_yet' },
    'no head and no reason': { ...filePage, head: null },
    'head and a reason': { ...filePage, notSyncedReason: 'no_content_yet' },
    'read-only without a reason': { ...filePage, readOnly: true },
    'a reason while writable': { ...filePage, readOnlyReason: 'published' },
    'a writable spreadsheet': { ...spreadsheet, readOnly: false, readOnlyReason: null },
    'an exact spreadsheet': { ...spreadsheet, fidelity: 'exact' },
    'a one-way file': { ...filePage, fidelity: 'oneway', readOnly: true, readOnlyReason: 'spreadsheet' },
    'a lossy file': { ...lossy, kind: 'file' },
    'lossy but writable': { ...documentPage, fidelity: 'lossy' },
    'formatting on an exact page': { ...documentPage, readOnly: true, readOnlyReason: 'document_formatting' },
    'an extension with a dot': { ...filePage, head: { ...filePage.head, extension: '.pdf' } },
    'an unprefixed hash': { ...filePage, head: { ...filePage.head, contentHash: 'a'.repeat(64) } },
    'a skipped space reason': { ...undisclosed, notSyncedReason: 'restricted_space' },
    'an extra field': { ...filePage, updatedAt: '2026-11-01T09:00:00.000Z' },
  }
  for (const [name, page] of Object.entries(invalid)) {
    assert.equal(SyncPageSchema.safeParse(page).success, false, name)
  }
})

test('journal rows name a page unless they are about a whole space', () => {
  const versionRow = {
    seq: '1042',
    spaceId: ids.space,
    pageId: ids.page,
    kind: 'version_created',
    versionId: ids.version,
    revision: 5,
    parentPageId: null,
    title: null,
    actorExecutorId: ids.executor,
    createdAt: '2026-11-03T10:00:00.000Z',
  }
  const spaceRow = { ...versionRow, pageId: null, kind: 'access_changed', versionId: null, revision: null }
  roundTrips(JournalRowSchema, versionRow)
  roundTrips(JournalRowSchema, spaceRow)
  assert.equal(new Set(FOLDER_SYNC_JOURNAL_KINDS).size, 10)
  assert.equal(JournalRowSchema.safeParse({ ...spaceRow, pageId: ids.page }).success, false)
  assert.equal(JournalRowSchema.safeParse({ ...versionRow, kind: 'page_moved', pageId: null }).success, false)
  assert.equal(JournalRowSchema.safeParse({ ...versionRow, versionId: null }).success, false)
  assert.equal(JournalRowSchema.safeParse({ ...versionRow, kind: 'page_deleted' }).success, false)
  assert.equal(JournalRowSchema.safeParse({ ...versionRow, actorId: 'someone' }).success, false)
})

test('every reason has a kind, every case is mapped, and every reason is reachable', () => {
  assert.deepEqual(Object.keys(FOLDER_SYNC_CONFLICT_REASON_KIND).sort(), [...FOLDER_SYNC_CONFLICT_REASONS].sort())
  assert.deepEqual(Object.keys(FOLDER_SYNC_CASE_REASONS).sort(), [...FOLDER_SYNC_MATRIX_CASES].sort())
  assert.equal(FOLDER_SYNC_MATRIX_CASES.length, 36 + 7)
  const reachable = new Set(Object.values(FOLDER_SYNC_CASE_REASONS).flat())
  for (const reason of FOLDER_SYNC_CONFLICT_REASONS) assert.ok(reachable.has(reason), `${reason} has no case`)
  for (const [matrixCase, reasons] of Object.entries(FOLDER_SYNC_CASE_REASONS)) {
    for (const reason of reasons) assert.ok(FolderSyncConflictReasonSchema.safeParse(reason).success, matrixCase)
  }
  // R1's rows are quarantines; R2's are conflicted copies.
  for (const reason of FOLDER_SYNC_CASE_REASONS.R1) assert.equal(FOLDER_SYNC_CONFLICT_REASON_KIND[reason], 'quarantined')
  for (const reason of FOLDER_SYNC_CASE_REASONS.R2) {
    assert.equal(FOLDER_SYNC_CONFLICT_REASON_KIND[reason], 'conflicted_copy')
  }
})

test('a conflict report agrees with its reason\'s kind and names its copy', () => {
  const report = conflictReport
  roundTrips(ConflictReportSchema, report)
  const quarantine = {
    ...report,
    kind: 'quarantined',
    reason: 'read_only_spreadsheet',
    copy: { relPath: 'Engineering/Budget (your edit – not synced – 2026-11-03 1015).xlsx', pageId: null },
  }
  roundTrips(ConflictReportSchema, quarantine)
  // The access-removed edit went to Deleted files, so there is no copy beside it.
  roundTrips(ConflictReportSchema, { ...quarantine, reason: 'access_removed_edit_kept', copy: null })
  const info = { ...report, kind: 'info', reason: 'renamed_in_nessie', copy: null }
  roundTrips(ConflictReportSchema, info)

  assert.equal(ConflictReportSchema.safeParse({ ...report, kind: 'info' }).success, false)
  assert.equal(ConflictReportSchema.safeParse({ ...report, copy: null }).success, false)
  assert.equal(ConflictReportSchema.safeParse({ ...info, copy: report.copy }).success, false)
  assert.equal(ConflictReportSchema.safeParse({ ...report, reason: 'clock_skew' }).success, false)
  assert.equal(ConflictReportSchema.safeParse({ ...report, relPath: '../escape.md' }).success, false)
})
