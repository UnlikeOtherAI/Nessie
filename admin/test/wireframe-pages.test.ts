import assert from 'node:assert/strict'
import test from 'node:test'
import { isBlankWireframe, wireframePages } from '../src/components/features/knowledge/wireframe/wireframe-pages'

test('package browsing shows named pages and hides every non-page document', () => {
  const page = (name: string) => JSON.stringify({ documentType: 'page', page: { name } })
  const component = JSON.stringify({ documentType: 'components', components: {} })
  assert.deepEqual(wireframePages({
    'content/pages/home.yaml': page('Home'),
    'content/pages/about.yaml': page('Přehled'),
    'content/pages/shared-module.yaml': component,
    'content/components/footer.yaml': component,
    'content/manifest.yaml': JSON.stringify({ documentType: 'manifest' }),
  }), [
    { path: 'content/pages/about.yaml', name: 'Přehled' },
    { path: 'content/pages/home.yaml', name: 'Home' },
  ])
})

test('a page without a display name uses its filename without the YAML extension', () => {
  assert.deepEqual(wireframePages({
    'content/pages/order-details.yml': JSON.stringify({ documentType: 'page', page: {} }),
  }), [{ path: 'content/pages/order-details.yml', name: 'order-details' }])
})

test('pages stand in the order the sitemap leads through them, and pages it leaves out come last', () => {
  const page = (id: string) => `documentType: page\nid: ${id}\npage: {id: ${id}, name: ${id}}\n`
  const files = { 'content/pages/about.yaml': page('about'), 'content/pages/home.yaml': page('home'),
    'content/pages/order.yaml': page('order'), 'content/pages/draft.yaml': page('draft') }
  const sitemap = 'documentType: sitemap\nroutes: [{id: home, page: home}, {id: order, page: order}, {id: about, page: about}]\n'
  const names = (content: Record<string, string>) => wireframePages(content).map((entry) => entry.name)
  assert.deepEqual(names({ ...files, 'content/sitemap.yaml': sitemap }), ['home', 'order', 'about', 'draft'])
  assert.deepEqual(names({ ...files, 'content/sitemap.yaml': 'routes: [' }), ['about', 'draft', 'home', 'order'])
})

test('a wireframe is blank until something stands on one of its pages', () => {
  const page = (content: unknown[]) => ({ page: { slots: [{ slotId: 'main', content }] } })
  assert.equal(isBlankWireframe([page([]), {}]), true)
  assert.equal(isBlankWireframe([page([]), page([{ id: 'title' }])]), false)
})
