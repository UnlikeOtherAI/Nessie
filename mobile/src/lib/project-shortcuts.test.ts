import assert from 'node:assert/strict'
import test from 'node:test'
import { parseProjectShortcuts, withProjectShortcuts } from './project-shortcuts'

const id = '11111111-1111-4111-8111-111111111111'
const project = { id, title: 'Delivery', path: `/projects/${id}`, selected: true, image: 'data:image/png;base64,YQ==' }

test('native project shortcuts accept bounded inline pictures and reject arbitrary routes', () => {
  assert.deepEqual(parseProjectShortcuts([project, project]), [project])
  assert.deepEqual(parseProjectShortcuts([{ ...project, path: 'https://example.test' }]), [])
  assert.deepEqual(parseProjectShortcuts(Array(21).fill(project)), [])
  for (const image of ['blob:document-only', 'https://example.test/image.png', 'data:image/png;base64,' + 'a'.repeat(131072)]) {
    assert.equal(parseProjectShortcuts([{ ...project, image }])[0]?.image, null)
  }
})

test('adding and removing shortcuts preserves section identities and selection', () => {
  const state = { index: 2, routes: ['channels', 'comms', 'projects', 'knowledge', 'admin', 'search']
    .map(key => ({ key, title: key })) }
  assert.equal(withProjectShortcuts(state, []), state)
  const selected = withProjectShortcuts(state, [project])
  assert.equal(selected.routes[selected.index]?.key, `project:${id}`)
  const section = withProjectShortcuts(state, [{ ...project, selected: false }])
  assert.equal(section.routes[section.index]?.key, 'projects')
  assert.deepEqual(section.routes.map(route => route.key),
    ['channels', 'comms', `project:${id}`, 'projects', 'knowledge', 'admin', 'search'])
})
