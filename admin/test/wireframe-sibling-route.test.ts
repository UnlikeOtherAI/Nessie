import assert from 'node:assert/strict'
import test from 'node:test'
import { packageRouteFile, siblingDocumentPath } from '../src/components/features/knowledge/wireframe/sibling-route'

const files = {
  'content/sitemap.yaml': JSON.stringify({ documentType: 'sitemap', id: 'sitemap', routes: [
    { id: 'zakazky', path: '/zakazky', page: 'zakazky_seznam' },
  ] }),
  'content/pages/zakazky.yaml': JSON.stringify({ documentType: 'page', id: 'zakazky_seznam', page: {} }),
  'content/pages/jine.yaml': JSON.stringify({ documentType: 'page', id: 'jine', page: {} }),
}

test('a route resolves to the file of the page it names', () => {
  assert.equal(packageRouteFile(files, 'zakazky'), 'content/pages/zakazky.yaml')
})

test('a route this package does not own, or a package without a sitemap, resolves to nothing', () => {
  assert.equal(packageRouteFile(files, 'sklad'), undefined)
  assert.equal(packageRouteFile({}, 'zakazky'), undefined)
})

test('a sitemap that nests its routes is read the same way', () => {
  assert.equal(packageRouteFile({ ...files, 'content/sitemap.yaml': JSON.stringify({
    documentType: 'sitemap', id: 'sitemap', sitemap: { routes: [{ id: 'sklad', page: 'jine' }] } }) }, 'sklad'),
  'content/pages/jine.yaml')
})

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

test('a package lists every route it names', async () => {
  const { packageRouteIds } = await import('../src/components/features/knowledge/wireframe/sibling-route')
  assert.deepEqual(packageRouteIds(files), ['zakazky'])
  assert.deepEqual(packageRouteIds({}), [])
})
