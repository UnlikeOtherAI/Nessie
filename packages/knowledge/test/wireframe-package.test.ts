import test from 'node:test'
import assert from 'node:assert/strict'
import { starterWireframe } from '@nessie/schemas'
import { validateWireframePackage } from '../src/wireframe-validation.js'
import { applyPackageDelta } from '@nessie/schemas'
import { parseProject, renderProject } from '@nessie/wireframes'

const starter = () => starterWireframe({ title: 'Website', home: 'Home', about: 'About', footer: 'Shared footer' })
const render = (files: Record<string, string>, mode: 'card' | 'line' = 'card') =>
  renderProject(Object.fromEntries(Object.entries(files).map(([path, source]) => [path.slice(8), source])), { mode })

test('starter renders two linked pages and a shared component in both display modes', () => {
  const content = starter()
  validateWireframePackage(content)
  for (const mode of ['card', 'line'] as const) {
    const project = render(content.files, mode)
    assert.deepEqual([...project.pages.keys()].sort(), ['about', 'home'])
    assert.match(project.pages.get('home')!, /<h1>Home<\/h1>/)
    assert.match(project.pages.get('about')!, /<h1>About<\/h1>/)
    for (const html of project.pages.values()) {
      assert.match(html, /Shared footer/)
      assert.match(html, new RegExp(`wf-mode-${mode}`))
      assert.match(html, /data-wf-interactions="[^"]*navigation/)
    }
  }
})
test('one shared component delta changes every page while preserving page source files', () => {
  const content = starter()
  const changed = applyPackageDelta(content, { revision: 0, operations: [{ type: 'edit_file',
    path: 'content/components/footer.yaml', find: 'Shared footer', replace: 'Updated footer' }] })
  validateWireframePackage(changed)
  assert.equal(changed.files['content/pages/home.yaml'], content.files['content/pages/home.yaml'])
  for (const html of render(changed.files).pages.values()) assert.match(html, /Updated footer/)
})
test('invalid YAML, duplicate page ids, recursive aliases and missing template are refused', () => {
  for (const source of ['broken: [', 'documentType: page\nid: about\n',
    'documentType: page\nid: home\npage: &loop {children: [*loop]}\n']) {
    const content = starter(); content.files['content/pages/home.yaml'] = source
    assert.throws(() => validateWireframePackage(content))
  }
  const missing = starter(); delete missing.files['content/templates.yaml']
  assert.throws(() => validateWireframePackage(missing), /templates/)
  assert.equal(parseProject(Object.fromEntries(Object.entries(starter().files).map(([path, body]) => [path.slice(8), body]))).pageIds.length, 2)
})

test('ambiguous shared definitions and page files outside the pages folder are refused', () => {
  const duplicate = starter()
  duplicate.files['content/another-components.yaml'] = duplicate.files['content/components.yaml']!
  assert.throws(() => validateWireframePackage(duplicate), /content\/components/)
  const misplaced = starter()
  misplaced.files['content/home.yaml'] = misplaced.files['content/pages/home.yaml']!
  delete misplaced.files['content/pages/home.yaml']
  assert.throws(() => validateWireframePackage(misplaced), /content\/pages/)
})
