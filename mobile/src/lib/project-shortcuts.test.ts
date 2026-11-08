import assert from 'node:assert/strict'
import test from 'node:test'
import { parseProjectShortcuts, withProjectShortcutPictures } from './project-shortcuts'

const id = '11111111-1111-4111-8111-111111111111'
const icon = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+aN1kAAAAASUVORK5CYII='
const project = { id, title: 'Delivery', path: `/projects/${id}`, selected: true, image: icon }

test('native project shortcuts accept bounded inline pictures and reject arbitrary routes', () => {
  assert.deepEqual(parseProjectShortcuts([project, project]), [project])
  assert.deepEqual(parseProjectShortcuts([{ ...project, path: 'https://example.test' }]), [])
  assert.deepEqual(parseProjectShortcuts(Array(81).fill(project)), [])
  for (const image of ['blob:document-only', 'https://example.test/image.png', 'data:image/png;base64,YQ==',
    'data:image/svg+xml;base64,PHN2Zy8+', icon + 'A'.repeat(48 * 1024)]) {
    assert.equal(parseProjectShortcuts([{ ...project, image }])[0]?.image, null)
  }
  const oversized = Buffer.from(icon.split(',')[1], 'base64')
  oversized.writeUInt32BE(1024, 16)
  assert.equal(parseProjectShortcuts([{ ...project, image: 'data:image/png;base64,'
    + oversized.toString('base64') }])[0]?.image, null)
})

test('project pictures cannot replace the navigation tab order or selection', () => {
  const state = { index: 2, routes: ['admin', `project:${id}`, 'channels', 'comms', 'projects', 'knowledge', 'search']
    .map(key => ({ key, title: key })) }
  assert.equal(withProjectShortcutPictures(state, []), state)
  const pictures = withProjectShortcutPictures(state, [project])
  assert.equal(pictures.index, state.index)
  assert.deepEqual(pictures.routes.map(route => route.key), state.routes.map(route => route.key))
  assert.equal(pictures.routes[1]?.image, project.image)
  assert.equal(withProjectShortcutPictures({ ...state, routes: [] }, [project]).routes.length, 0)
})
