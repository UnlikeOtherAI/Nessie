import assert from 'node:assert/strict'
import test from 'node:test'

import { cleanKnowledgeDocumentSearch } from '../src/components/features/knowledge/knowledge-document-search.js'

test('deleting or closing an open wireframe clears wfPackage, wfFile, and wfFullscreen from the URL', () => {
  assert.equal(
    cleanKnowledgeDocumentSearch('?wfPackage=wf-123&wfFile=pages%2Fhome.wf', 'wf-123', undefined),
    '',
  )
  assert.equal(
    cleanKnowledgeDocumentSearch('?wfPackage=wf-123&wfFile=pages%2Fhome.wf&wfFullscreen=1&tab=docs', 'wf-123', 'folder-1'),
    'tab=docs',
  )
  assert.equal(
    cleanKnowledgeDocumentSearch('?wfPackage=wf-123&wfFile=pages%2Fhome.wf&versionId=v2', 'wf-123', 'other-doc'),
    '',
  )
})

test('restoring or staying on the same wireframe preserves wfPackage, wfFile, and wfFullscreen', () => {
  assert.equal(
    cleanKnowledgeDocumentSearch('?wfPackage=wf-123&wfFile=pages%2Fhome.wf&wfFullscreen=1', 'wf-123', 'wf-123'),
    'wfPackage=wf-123&wfFile=pages%2Fhome.wf&wfFullscreen=1',
  )
})

test('strips legacy deep-link query params while preserving unrelated query parameters', () => {
  assert.equal(
    cleanKnowledgeDocumentSearch('?pageId=p1&spaceId=s1&folder=f1&wfFile=orphan.wf&view=tree', 'wf-123', undefined),
    'view=tree',
  )
})
