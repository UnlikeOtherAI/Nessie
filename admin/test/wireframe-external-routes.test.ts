import assert from 'node:assert/strict'
import test from 'node:test'
import { parseProject, renderProject } from '@nessie/wireframes'
import { STUB, withExternalRoutes } from '../src/components/features/knowledge/wireframe/external-routes'

const files: Record<string, string> = {
  'manifest.yaml': JSON.stringify({ documentType: 'manifest', specVersion: '1.1', id: 'm', name: 'M' }),
  'sitemap.yaml': JSON.stringify({ documentType: 'sitemap', specVersion: '1.1', id: 'sitemap', defaultTemplate: 'app',
    routes: [{ id: 'home', path: '/', page: 'home', template: 'app' }] }),
  'templates.yaml': JSON.stringify({ documentType: 'templates', specVersion: '1.1', id: 'templates',
    templates: { app: { layout: { type: 'stack' }, regions: [{ id: 'body', kind: 'slot' }] } } }),
  'pages/home.yaml': JSON.stringify({ documentType: 'page', specVersion: '1.1', id: 'home', page: {
    id: 'home', template: 'app', viewport: { device: 'web' }, slots: [{ slotId: 'body', content: [
      { id: 'menu', component: 'menu', props: { items: [{ label: 'Sklad', route: 'sklad' }, { label: 'Domů', route: 'home' }] } },
    ] }] } }),
}

test('a route that lives in a sibling package is drawn as a link, not as dead text', () => {
  const plain = renderProject(files, { mode: 'card' }).pages.get('home') ?? ''
  assert.ok(!plain.includes('data-wf-route-target="sklad"'))
  const stood = withExternalRoutes(files, parseProject(files), ['sklad'])
  const html = renderProject(stood.files, { mode: 'card' }).pages.get('home') ?? ''
  assert.ok(html.includes('data-wf-route-target="sklad"'))
  assert.deepEqual(stood.ids, ['sklad'])
  assert.ok(renderProject(stood.files, { mode: 'card' }).pages.has(STUB + 'sklad'))
})

test('a route the package already owns is left alone, and nothing is added without siblings', () => {
  assert.deepEqual(withExternalRoutes(files, parseProject(files), ['home']).ids, [])
  assert.equal(withExternalRoutes(files, parseProject(files), []).files, files)
})
