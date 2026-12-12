import assert from 'node:assert/strict'
import test from 'node:test'
import { isKnowledgeAncestorPath, knowledgeDocumentPath, knowledgeItemTarget, readKnowledgeDocumentPath } from '../src/navigation/knowledge-document-path'
import { surfaceScreen } from '../src/navigation/surface-lookup'
import { ownsKnowledgeDocumentStage } from '../src/navigation/knowledge-document-path'

test('folder ancestry and a document are retained in a reloadable address', () => {
  const path = knowledgeDocumentPath('/knowledge-base/latest', 'space', ['parent', 'child', 'report'])
  assert.equal(path, '/knowledge-base/spaces/space/items/parent/child/report')
  assert.deepEqual(readKnowledgeDocumentPath(path), ['parent', 'child', 'report'])
  assert.equal(knowledgeDocumentPath(path, 'space', ['parent']), '/knowledge-base/spaces/space/items/parent')
})

test('project and agent documents retain their owning surface', () => {
  assert.equal(knowledgeDocumentPath('/projects/p/docs', 's', ['d']), '/projects/p/docs/spaces/s/items/d')
  assert.equal(knowledgeDocumentPath('/knowledge-base/agents/a', 's', ['d']), '/knowledge-base/agents/a/items/d')
  for (const [base, nested] of [
    ['/knowledge-base/spaces/s', '/knowledge-base/spaces/s/items/f/d'],
    ['/knowledge-base/agents/a', '/knowledge-base/agents/a/items/f/d'],
    ['/projects/p/docs', '/projects/p/docs/spaces/s/items/f/d'],
  ]) {
    assert.deepEqual(surfaceScreen(nested!), surfaceScreen(base!))
  }
})

test('ids are escaped and malformed URLs do not throw', () => {
  assert.deepEqual(readKnowledgeDocumentPath(knowledgeDocumentPath('/knowledge-base', 's', ['a b'])), ['a b'])
  assert.equal(readKnowledgeDocumentPath('/knowledge-base/spaces/s'), null)
  assert.equal(readKnowledgeDocumentPath('/knowledge-base/spaces/s/items/%E0%A4%A'), null)
})

test('Back to an ancestor replaces while forward and sibling browsing push', () => {
  assert.equal(isKnowledgeAncestorPath(['folder', 'report'], ['folder']), true)
  assert.equal(isKnowledgeAncestorPath(['folder'], []), true)
  assert.equal(isKnowledgeAncestorPath(['folder'], ['folder', 'report']), false)
  assert.equal(isKnowledgeAncestorPath(['folder', 'report'], ['other']), false)
  assert.equal(isKnowledgeAncestorPath(['folder'], ['folder']), false)
})

test('retained Knowledge directories cannot claim a selected document from its actual owner', () => {
  for (const path of ['/knowledge-base', '/knowledge-base/latest', '/knowledge-base/shared-with-me', '/knowledge-base/agents']) {
    assert.equal(ownsKnowledgeDocumentStage(path), false)
  }
  for (const path of [
    '/knowledge-base/spaces/s/items/f/d', '/knowledge-base/agents/a/items/d',
    '/projects/p/docs/spaces/s/items/d', '/projects/p/docs', '/admin/agents/a',
  ]) {
    assert.equal(ownsKnowledgeDocumentStage(path), true)
  }
})

test('an item link identifies only the requested document in the Finder and its standalone window', () => {
  const target = { pageId: 'leaf', spaceId: 'space' }
  assert.deepEqual(knowledgeItemTarget('/knowledge-base/spaces/space/items/leaf'), target)
  assert.deepEqual(knowledgeItemTarget('/knowledge-base/spaces/space/items/old-parent/leaf'), target)
  assert.deepEqual(knowledgeItemTarget('/documents/space/leaf'), target)
  assert.equal(knowledgeItemTarget('/knowledge-base/shared-with-me'), undefined)
  assert.equal(knowledgeItemTarget('/knowledge-base/spaces/space'), undefined)
})
