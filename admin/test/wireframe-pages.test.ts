import assert from 'node:assert/strict'
import test from 'node:test'
import { wireframePages } from '../src/components/features/knowledge/wireframe/wireframe-pages'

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
