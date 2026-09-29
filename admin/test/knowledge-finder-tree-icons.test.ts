import assert from 'node:assert/strict'
import test from 'node:test'

import { documentsTreeIcon } from '../src/components/features/knowledge/finder/buildDocumentsTreeModel'
import type { KnowledgePageRecord } from '../src/facades/knowledge/hooks'

test('Tree gives images and documents quiet outline marks beside folders', () => {
  const mark = (kind: KnowledgePageRecord['kind'], title: string) => documentsTreeIcon({ kind, title })

  assert.equal(mark('folder', 'Contracts'), 'folder')
  assert.equal(mark('file', 'photo.png'), 'fileImage')
  assert.equal(mark('file', 'report.pdf'), 'fileText')
  assert.equal(mark('file', 'archive.unknown'), 'fileText')
  assert.equal(mark('document', 'Notes'), 'fileText')
  assert.equal(mark('spreadsheet', 'Budget'), 'spreadsheet')
  // A document named like a picture is still a document.
  assert.equal(mark('document', 'photo.png'), 'fileText')
})
