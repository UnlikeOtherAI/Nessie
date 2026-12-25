import test from 'node:test'
import assert from 'node:assert/strict'
import { linkedWireframe } from './linked-wireframe-fixture.mjs'
import { validateWireframePackage } from '../src/wireframe-validation.js'
import { wireframeRouteIndex } from '../src/wireframe-route-index.js'
import { applyPackageDelta } from '@nessie/schemas'
import { parseProject, renderProject } from '@nessie/wireframes'

const starter = () => linkedWireframe({ title: 'Website', home: 'Home', about: 'About', footer: 'Shared footer' })
const render = (files: Record<string, string>, mode: 'card' | 'line' = 'card') =>
  renderProject(Object.fromEntries(Object.entries(files).map(([path, source]) => [path.slice(8), source])), { mode })

test('route index resolves nested sitemap IDs to actual filenames and skips corrupt YAML', () => {
  const content = starter()
  content.files['content/pages/home.yaml'] = 'bad: ['
  content.files['content/pages/renamed.yml'] = content.files['content/pages/about.yaml']!
  delete content.files['content/pages/about.yaml']
  content.files['content/sitemap.yaml'] = `sitemap:
  routes:
    - { id: start, page: home }
    - { id: details, page: about }
    - { id: details, page: home }
    - { id: missing, page: nowhere }
`
  assert.deepEqual(wireframeRouteIndex(JSON.stringify(content)), [
    { id: 'start', file: null },
    { id: 'details', file: 'content/pages/renamed.yml' },
    { id: 'missing', file: null },
  ])
  content.files['content/sitemap.yaml'] = 'bad: ['
  assert.deepEqual(wireframeRouteIndex(JSON.stringify(content)), [])
  assert.deepEqual(wireframeRouteIndex('not a package'), [])
})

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
  const files = Object.fromEntries(Object.entries(starter().files).map(([path, body]) => [path.slice(8), body]))
  assert.equal(parseProject(files).pageIds.length, 2)
})

test('ambiguous shared definitions and page files outside the pages folder are refused', () => {
  const duplicate = starter()
  duplicate.files['content/another-components.yaml'] = duplicate.files['content/components.yaml']!
  assert.throws(() => validateWireframePackage(duplicate), /Duplicate wireframe document/)
  const misplaced = starter()
  misplaced.files['content/home.yaml'] = misplaced.files['content/pages/home.yaml']!
  delete misplaced.files['content/pages/home.yaml']
  assert.throws(() => validateWireframePackage(misplaced), /content\/pages/)
})

test('module imports are namespaced, page-local and reflected by shared edits', () => {
  const content = starter()
  const module = (text: string) => JSON.stringify({ documentType: 'components', specVersion: '1.1', id: 'local',
    components: { note: { root: { id: 'note', component: 'text', props: { text } } } } })
  for (const id of ['home', 'about']) {
    content.files[`content/components/${id}.yaml`] = module(`${id} only`)
    const path = `content/pages/${id}.yaml`
    const page = JSON.parse(content.files[path]!)
    page.imports = { local: `../components/${id}.yaml` }
    page.page.slots[0].content.push({ id: 'local_note', use: 'local.note' })
    content.files[path] = JSON.stringify(page)
  }
  validateWireframePackage(content)
  const pages = render(content.files).pages
  assert.match(pages.get('home')!, /home only/)
  assert.doesNotMatch(pages.get('home')!, /about only/)
  assert.match(pages.get('about')!, /about only/)
})

test('missing, escaping, non-component, cyclic and conflicting imports save nothing', () => {
  for (const target of ['components/missing.yaml', '../outside.yaml', '/etc/passwd',
    'https://example.invalid/footer.yaml', 'pages/home.yaml']) {
    const content = starter()
    const root = JSON.parse(content.files['content/components.yaml']!)
    root.imports.shared = target
    content.files['content/components.yaml'] = JSON.stringify(root)
    assert.throws(() => validateWireframePackage(content))
  }
  const cyclic = starter()
  const footer = JSON.parse(cyclic.files['content/components/footer.yaml']!)
  footer.imports = { cycle: '../components.yaml' }
  cyclic.files['content/components/footer.yaml'] = JSON.stringify(footer)
  assert.throws(() => validateWireframePackage(cyclic), /Circular component import/)
})

test('legacy root component definitions remain usable', () => {
  const content = starter()
  const module = JSON.parse(content.files['content/components/footer.yaml']!)
  delete content.files['content/components/footer.yaml']
  content.files['content/components.yaml'] = JSON.stringify(module)
  content.files['content/templates.yaml'] = content.files['content/templates.yaml']!.replace('shared.footer', 'footer')
  validateWireframePackage(content)
  for (const html of render(content.files).pages.values()) assert.match(html, /Shared footer/)
})


test('legacy singleton component filenames and unused module expansion remain safe', () => {
  const legacy = starter()
  const root = JSON.parse(legacy.files['content/components.yaml']!)
  legacy.files['content/library.yml'] = JSON.stringify(root)
  delete legacy.files['content/components.yaml']
  validateWireframePackage(legacy)
  for (const html of render(legacy.files).pages.values()) assert.match(html, /Shared footer/)
  const content = starter()
  const definitions: Record<string, unknown> = { leaf: { root: { id: 'leaf', component: 'text', props: { text: 'Leaf' } } } }
  for (let i = 0; i < 18; i++) definitions[`level${i}`] = { root: { id: `node${i}`, component: 'section',
    children: [0, 1].map(n => ({ id: `use${n}`, use: i ? `level${i - 1}` : 'leaf' })) } }
  content.files['content/components/unused.yaml'] = JSON.stringify({ documentType: 'components', id: 'unused',
    specVersion: '1.1', components: definitions })
  assert.throws(() => validateWireframePackage(content), /too large/)
})

test('module validation preserves references to project components', () => {
  const content = starter()
  const root = JSON.parse(content.files['content/components.yaml']!)
  root.components.global_label = { root: { id: 'global_label', component: 'text', props: { text: 'Global label' } } }
  content.files['content/components.yaml'] = JSON.stringify(root)
  const module = JSON.parse(content.files['content/components/footer.yaml']!)
  module.components.footer.root = { id: 'footer', use: 'global_label' }
  content.files['content/components/footer.yaml'] = JSON.stringify(module)
  validateWireframePackage(content)
  for (const html of render(content.files).pages.values()) assert.match(html, /Global label/)
})

test('unused module validation measures global references without local shadowing', () => {
  const content = starter()
  const root = JSON.parse(content.files['content/components.yaml']!)
  root.components.global0 = { root: { id: 'leaf', component: 'text', props: { text: 'Global leaf' } } }
  for (let i = 1; i <= 7; i++) root.components[`global${i}`] = { root: { id: `node${i}`, component: 'section',
    children: [0, 1].map(n => ({ id: `instance${n}`, use: `global${i - 1}` })) } }
  root.components.global_wrapper = { root: { id: 'wrapper', use: 'global7' } }
  content.files['content/components.yaml'] = JSON.stringify(root)
  content.files['content/components/unused.yaml'] = JSON.stringify({ documentType: 'components', id: 'unused', components: {
    global7: { root: { id: 'local', component: 'text', props: { text: 'Module leaf' } } },
    footer: { root: { id: 'footer', component: 'section', children: Array.from({ length: 64 }, (_, i) =>
      ({ id: `wrapper${i}`, use: 'global_wrapper' })) } },
  } })
  assert.throws(() => validateWireframePackage(content), /too large/)
})

test('unused circular and unknown component references are rejected before any preview renders', () => {
  for (const use of ['missing', 'loop']) {
    const content = starter()
    content.files['content/components/unused.yaml'] = JSON.stringify({ documentType: 'components', id: 'unused',
      components: { loop: { root: { id: 'loop', use } } } })
    assert.throws(() => validateWireframePackage(content), /Unknown component|Circular/)
  }
})
