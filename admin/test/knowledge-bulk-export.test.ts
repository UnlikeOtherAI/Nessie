import assert from 'node:assert/strict'
import { test } from 'node:test'
import { exportEntries, exportName, uniqueExportPath, BULK_DOWNLOAD_MAX_ITEMS } from '../src/facades/knowledge/bulk-export-plan'
import type { KnowledgePageRecord } from '../src/facades/knowledge/hooks'

const page = (id: string, title: string, parentPageId: string | null = null,
  kind: KnowledgePageRecord['kind'] = 'file'): KnowledgePageRecord => ({
  id, title, parentPageId, kind, spaceId: 'space', status: 'draft', summary: null, metadata: null,
  position: 0, labels: [], latestVersion: null, publishedVersion: null, publishedVersionId: null,
  sourceRef: '', visibilityReason: '', policyChainTrace: [], createdAt: '', updatedAt: '',
})

test('exports selected subtrees once without unrelated siblings, preserving empty folders', () => {
  const pages = [page('folder', 'Work', null, 'folder'), page('file', 'Notes.md', 'folder'),
    page('empty', 'Empty', 'folder', 'folder'), page('outside', 'Private.txt')]
  assert.deepEqual(exportEntries(pages, ['file', 'folder']).map(entry => entry.directory),
    ['Work', 'Work/Notes.md', 'Work/Empty'])
})

test('archive names cannot traverse folders and duplicate names remain distinct', () => {
  assert.equal(exportName('../file\\name\u0000'), '.._file_name_')
  assert.equal(exportName('..'), 'Document')
  assert.deepEqual(exportEntries([page('a', 'Notes'), page('b', 'notes'), page('c', 'Notes (2)')],
    ['a', 'b', 'c']).map(entry => entry.directory), ['Notes', 'notes (2)', 'Notes (2) (2)'])
})

test('refuses disappeared, transferring and cyclic selections instead of emitting incomplete archives', () => {
  assert.throws(() => exportEntries([], ['missing']))
  assert.throws(() => exportEntries([{ ...page('x', 'X'), transfer: { operation: 'move' } } as KnowledgePageRecord], ['x']))
  assert.throws(() => exportEntries([page('a', 'A', 'b', 'folder'), page('b', 'B', 'a', 'folder')], ['a']))
})

test('counts descendants toward the archive item limit', () => {
  const rows = [page('folder', 'Folder', null, 'folder'),
    ...Array.from({ length: BULK_DOWNLOAD_MAX_ITEMS }, (_, i) => page(String(i), `File ${i}`, 'folder'))]
  assert.throws(() => exportEntries(rows, ['folder']), RangeError)
})

test('export extension collisions preserve bytes under distinct usable filenames', () => {
  const used = new Set(['notes.md'])
  assert.equal(uniqueExportPath('Notes.md', used), 'Notes (2).md')
  assert.equal(uniqueExportPath('Notes.md', used), 'Notes (3).md')
})
