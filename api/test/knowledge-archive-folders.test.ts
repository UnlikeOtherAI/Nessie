import assert from 'node:assert/strict'
import test from 'node:test'
import { archiveExtractionPlan, type ArchiveEntry } from '../src/lib/archive.js'

const entry = (name: string): ArchiveEntry => ({
  name, isDirectory: name.endsWith('/'), size: 0, compressedSize: 0, isText: false,
})

test('archive extraction creates only ancestors of actual files, including zero-byte files', () => {
  const file = entry('reports/november/empty.txt')
  const plan = archiveExtractionPlan([
    entry('unused/'), entry('reports/unused/'), entry('reports/'), file, entry('top-level.txt'),
  ])
  assert.deepEqual(plan.folders, ['reports', 'reports/november'])
  assert.deepEqual(plan.files, [file, entry('top-level.txt')])
})

test('empty and directory-only archives have nothing to materialize', () => {
  assert.deepEqual(archiveExtractionPlan([]), { files: [], folders: [] })
  assert.deepEqual(archiveExtractionPlan([entry('empty/'), entry('empty/nested/')]), { files: [], folders: [] })
})
