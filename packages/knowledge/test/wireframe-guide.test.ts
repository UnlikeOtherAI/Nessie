import assert from 'node:assert/strict'
import test from 'node:test'
import { applyPackageDelta, starterWireframe, type DocumentPackage } from '@nessie/schemas'
import { parseYaml, renderProject } from '@nessie/wireframes'
import { WIREFRAME_GUIDE, WIREFRAME_GUIDE_PAGE, WIREFRAME_GUIDE_PHONE } from '../../../worker/src/run/pa-tools/wireframe-guide.js'
import { validateWireframePackage } from '../src/wireframe-validation.js'

const render = (content: DocumentPackage) => renderProject(
  Object.fromEntries(Object.entries(content.files).map(([path, source]) => [path.slice(8), source])), { mode: 'card' })
const withHome = (page: string) => applyPackageDelta(starterWireframe({ title: 'Harbour Bakery', home: 'Home' }), {
  revision: 0, operations: [{ type: 'write_file', path: 'content/pages/home.yaml', content: page }],
})

test('a new wireframe opens as one empty page under its name', () => {
  const starter = starterWireframe({ title: 'Pekárna "U mola"', home: 'Domů' })
  validateWireframePackage(starter)
  const { pages } = render(starter)
  assert.deepEqual([...pages.keys()], ['home'])
  assert.match(pages.get('home')!, /Pekárna (?:"|&quot;)U mola(?:"|&quot;)/)
})

test('the guide’s example page is one the engine draws as it is', () => {
  const content = withHome(WIREFRAME_GUIDE_PAGE)
  validateWireframePackage(content)
  const html = render(content).pages.get('home')!
  for (const words of ['Bread worth getting up for', 'Dark rye', 'Place order', 'Your name']) assert.ok(html.includes(words), words)
})

test('the guide’s phone app has its bar, its tabs and the page between them', () => {
  const phone = WIREFRAME_GUIDE_PAGE.replace('viewport: {device: web}', 'viewport: {device: mobile, orientation: portrait}')
  const content = applyPackageDelta(withHome(phone), { revision: 0, operations: [
    { type: 'write_file', path: 'content/templates.yaml', content: WIREFRAME_GUIDE_PHONE }] })
  validateWireframePackage(content)
  const html = render(content).pages.get('home')!
  for (const words of ['wf-app_bar', 'wf-bottom_tab_bar', 'Today', 'Bread worth getting up for']) assert.ok(html.includes(words), words)
})

test('every element the guide names is one the engine has', () => {
  const elements = WIREFRAME_GUIDE.slice(WIREFRAME_GUIDE.indexOf('# Elements'), WIREFRAME_GUIDE.indexOf('icon takes'))
  const names = [...elements.replaceAll(/\{[^{}]*(?:\{[^{}]*\}[^{}]*)*\}/g, '{}').matchAll(/([a-z_]+) \{\}/g)].map((match) => match[1]!)
  assert.ok(names.length > 30, String(names.length))
  for (const name of new Set([...names, 'app_bar', 'bottom_tab_bar'])) {
    const page = `documentType: page\nspecVersion: "1.1"\nid: home\npage:\n  id: home\n  template: main\n  viewport: {device: web}\n`
      + `  slots:\n    - slotId: main\n      content:\n        - {id: node, component: ${name}, props: {}}\n`
    assert.match(render(withHome(page)).pages.get('home')!, new RegExp(`wf-${name.replaceAll('_', '[-_]')}`), name)
  }
})

test('an unfinished page can be drawn at almost every line, so it is watched while it is written', () => {
  const lines = WIREFRAME_GUIDE_PAGE.trimEnd().split('\n')
  const drawn = lines.filter((_, index) => {
    const text = `${lines.slice(0, index + 1).join('\n')}\n`
    try { parseYaml(text); return render(withHome(text)).pages.has('home') } catch { return false }
  })
  assert.ok(drawn.length >= lines.length - 8, `${drawn.length} of ${lines.length}`)
})
