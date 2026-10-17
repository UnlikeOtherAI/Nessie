import assert from 'node:assert/strict'
import test from 'node:test'
import { collectRouterPaths, collectComposedRouterPaths } from './route-declarations.mjs'

const root = 'admin/src/router.tsx'
const child = 'admin/src/router-feature.tsx'
const sources = {
  [root]: `import { routes } from './router-feature';
    const router = createBrowserRouter([{ path: '/parent', children: [{ path: 'child' }] }, ...routes()])`,
  [child]: `export const routes = () => [{ path: '/feature' }]`,
}
test('actual composition resolves explicit factory modules and nested paths', () => {
  assert.deepEqual(collectComposedRouterPaths((file) => sources[file], [root, child]),
    ['/parent', '/parent/child', '/feature'])
  assert.deepEqual(collectRouterPaths(`[{children:[{path:'child'}],path:'/parent'}]`), ['/parent', '/parent/child'])
})
test('omitted composed modules and stale declared modules both fail', () => {
  assert.throws(() => collectComposedRouterPaths((file) => sources[file], [root]), /missing from manifest/)
  assert.throws(() => collectComposedRouterPaths((file) => sources[file], [root, child, 'unused.tsx']), /Uncomposed/)
})
test('unsupported dynamic paths, interpolation, shorthand and spread composition fail closed', () => {
  for (const declaration of ['path: routePath', 'path: `/dynamic/${id}`', 'path', '[key]: "/computed"']) {
    assert.throws(() => collectComposedRouterPaths(() => `createBrowserRouter([{${declaration}}])`, [root]))
    assert.throws(() => collectRouterPaths(`[{${declaration}}]`))
  }
  assert.throws(() => collectComposedRouterPaths(() => 'createBrowserRouter([...unknown])', [root]), /composition/)
})
test('quoted and static template paths are parsed without scanning comments or element strings', () => {
  assert.deepEqual(collectRouterPaths('/* path: "/wrong" */ [{"path": `/right`, element: "path: fake"}]'), ['/right'])
})
