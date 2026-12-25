import assert from 'node:assert/strict'
import test from 'node:test'
import { starterWireframe } from '@nessie/schemas'
import { truncateToolResult } from '../tool-util.js'
import { packageOverview } from './wireframe-package.js'

const page = { id: 'p1', revision: 3 }

test('the first read of a wireframe is never cut: a file is whole in it or left out', () => {
  const small = starterWireframe({ title: 'Bakery', home: 'Home' })
  for (const [files, chars] of [[2, 400], [12, 1_900], [30, 1_200], [6, 4_100], [3, 9_000]] as const) {
    const long = '- {id: a, component: text, props: {text: "Bread"}}\n'.repeat(Math.ceil(chars / 50)).slice(0, chars)
    const content = { ...small, files: { ...small.files,
      ...Object.fromEntries(Array.from({ length: files }, (_, at) => [`content/pages/page_${at}.yaml`, long])) } }
    const overview = packageOverview(page, content, 24_000)
    const said = JSON.stringify(overview)
    assert.ok(truncateToolResult(said) === said, `${files} files of ${chars}: ${said.length}`)
    for (const [path, text] of Object.entries(overview.content)) assert.equal(text, content.files[path])
    assert.deepEqual(overview.files, Object.keys(content.files))
    assert.ok(Object.keys(overview.content).length > 0)
  }
})

test('a new wireframe is read whole, and how to begin comes last', () => {
  const content = starterWireframe({ title: 'Bakery', home: 'Home' })
  const overview = packageOverview(page, content, 24_000)
  assert.deepEqual(overview.content, content.files)
  assert.equal(Object.keys(overview).at(-1), 'next')
})
