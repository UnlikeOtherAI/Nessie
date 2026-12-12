import assert from 'node:assert/strict'

/** Shared fixtures of the folder sync contract tests. */

export const ids = {
  executor: '00000000-0000-4000-8000-000000000001',
  space: '00000000-0000-4000-8000-000000000002',
  page: '00000000-0000-4000-8000-000000000003',
  version: '00000000-0000-4000-8000-000000000004',
  parent: '00000000-0000-4000-8000-000000000005',
  conflict: '00000000-0000-4000-8000-000000000006',
  batch: '00000000-0000-4000-8000-000000000007',
  upload: '00000000-0000-4000-8000-000000000008',
  key: '00000000-0000-4000-8000-000000000009',
  operation: '00000000-0000-4000-8000-00000000000a',
}

export const hash = (character: string): string => `sha256:${character.repeat(64)}`

/** Parses, serialises to JSON and parses again: nothing is lost on the wire. */
export const roundTrips = (schema: { parse: (value: unknown) => unknown }, value: unknown): void => {
  const parsed = schema.parse(value)
  assert.deepEqual(schema.parse(JSON.parse(JSON.stringify(parsed))), parsed)
}

export const filePage = {
  id: ids.page,
  spaceId: ids.space,
  parentPageId: ids.parent,
  kind: 'file',
  title: 'Quarterly report.pdf',
  revision: 4,
  createdAt: '2026-11-01T09:00:00.000Z',
  head: {
    versionId: ids.version,
    contentHash: hash('a'),
    byteLength: 13_715,
    mime: 'application/pdf',
    extension: 'pdf',
  },
  readOnly: false,
  readOnlyReason: null,
  fidelity: 'exact',
  notSyncedReason: null,
}

export const conflictReport = {
  clientConflictId: ids.conflict,
  kind: 'conflicted_copy',
  reason: 'edited_on_both_sides',
  relPath: 'Engineering/Plan.md',
  pageId: ids.page,
  copy: { relPath: 'Engineering/Plan (conflicted copy – Minis – 2026-11-03 1015).md', pageId: ids.parent },
  occurredAt: '2026-11-03T10:15:00.000Z',
}

export const counts = {
  entries: 120,
  pendingUploads: 1,
  pendingDownloads: 2,
  openConflicts: 1,
  waiting: 0,
  errors: 0,
  heldDeletes: 0,
  notSynced: 3,
}

export const heldDeletes = {
  batchId: ids.batch,
  count: 31,
  sample: ['Engineering/Old/a.md', 'Engineering/Old/b.md'],
  reason: 'mass_delete',
}

/** The signed envelope every daemon sync body starts with. */
export const signed = (operation: string) => ({
  connectionEpoch: '7',
  executorId: ids.executor,
  observedAt: '2026-11-03T10:00:00.000Z',
  operation,
  signature: 's'.repeat(86),
})

/**
 * Bodies as they were before operation receipts, the archive guard and
 * guarded resolution: each omits the fields T0.1 added as optional, and
 * must keep parsing.
 */
export const staleBodies = {
  writeDocument: {
    ...signed('write_document'), pageId: ids.page, baseRevision: 4, baseVersionId: ids.version,
    markdown: 'Hello\n', changeComment: 'Synced from Minis',
  },
  archive: { ...signed('archive'), pageId: ids.page, baseRevision: 3, heldDeleteBatchId: null, descendantHash: hash('a') },
  newVersionIntent: {
    kind: 'new_version', pageId: ids.page, baseRevision: 2, baseVersionId: ids.version, changeComment: 'Synced',
  },
  resolveInstruction: { clientConflictId: ids.conflict, resolution: 'keep_mine' },
}
