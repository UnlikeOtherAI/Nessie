import assert from 'node:assert/strict'
import test from 'node:test'
import { siblingDocumentPath } from '../src/components/features/knowledge/wireframe/sibling-route'

test('a sibling keeps the folder and changes only the document it opens', () => {
  assert.equal(siblingDocumentPath('/knowledge-base/spaces/s1/items/f1/p1', 'p1', 'p2'),
    '/knowledge-base/spaces/s1/items/f1/p2')
  assert.equal(siblingDocumentPath('/projects/x/docs/spaces/s1/items/f1/p1', 'p1', 'p2'),
    '/projects/x/docs/spaces/s1/items/f1/p2')
  assert.equal(siblingDocumentPath('/documents/s1/p1', 'p1', 'p2'), '/documents/s1/p2')
})

test('an address that is not this package has no sibling address', () => {
  assert.equal(siblingDocumentPath('/knowledge-base/spaces/s1/items/f1/other', 'p1', 'p2'), undefined)
})

test('fullscreen is a flag in the address that other package parameters leave alone', async () => {
  const { isWireframeFullscreen, wireframeFullscreenTarget } = await import(
    '../src/components/features/knowledge/wireframe/file-route')
  const base = { pathname: '/documents/s1/p1', search: '?wfPackage=p1&wfFile=a', hash: '#x' }
  const on = wireframeFullscreenTarget(base, true)
  assert.equal(isWireframeFullscreen(on.search), true)
  assert.equal(new URLSearchParams(on.search).get('wfFile'), 'a')
  const off = wireframeFullscreenTarget(on, false)
  assert.equal(isWireframeFullscreen(off.search), false)
  assert.equal(off.search, '?wfPackage=p1&wfFile=a')
  assert.equal(wireframeFullscreenTarget({ ...base, search: '?wfFullscreen=1' }, false).search, '')
})

test('a sibling file target preserves the surrounding document URL', async () => {
  const { wireframeFileTarget } = await import('../src/components/features/knowledge/wireframe/file-route')
  const location = { pathname: '/projects/p/docs/spaces/s/items/f/a',
    search: '?view=columns&wfPackage=a&wfFile=old&wfFullscreen=1', hash: '#anchor' }
  const target = wireframeFileTarget(location, 'b', 'content/pages/orders.yaml',
    siblingDocumentPath(location.pathname, 'a', 'b'))
  assert.deepEqual(target, { pathname: '/projects/p/docs/spaces/s/items/f/b',
    search: '?view=columns&wfPackage=b&wfFile=content%2Fpages%2Forders.yaml&wfFullscreen=1', hash: '#anchor' })
})
