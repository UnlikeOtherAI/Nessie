import assert from 'node:assert/strict'
import test from 'node:test'
import { readWrittenFiles } from './written-files.js'

const text = '=== content/pages/home.yaml\nid: home\nname: "Domů"\n=== content/pages/order.yaml\nid: order'

test('each file is what stands between its line and the next one', () => {
  assert.deepEqual(readWrittenFiles(text), { before: '', files: [
    { path: 'content/pages/home.yaml', content: 'id: home\nname: "Domů"\n' },
    { path: 'content/pages/order.yaml', content: 'id: order\n' },
  ] })
  assert.deepEqual(readWrittenFiles('Here it is:\nid: home').files, [])
  assert.equal(readWrittenFiles('Here it is:\n=== content/a.yaml\nid: a\n').before, 'Here it is:')
  assert.deepEqual(readWrittenFiles('').files, [])
})

test('while it is written a file only ever grows, and no half of a file line is part of one', () => {
  const seen = new Map<string, string>()
  for (let end = 1; end <= text.length; end += 1) {
    for (const { path, content } of readWrittenFiles(text.slice(0, end), { unfinished: true }).files) {
      assert.ok(content.startsWith(seen.get(path) ?? ''), `${end}: ${path}`)
      assert.doesNotMatch(content, /=/)
      seen.set(path, content)
    }
  }
  assert.equal(seen.get('content/pages/home.yaml'), 'id: home\nname: "Domů"\n')
  assert.equal(seen.get('content/pages/order.yaml'), 'id: order')
})

test('a first document without its file line goes where its type and id say', () => {
  const page = 'documentType: page\nspecVersion: "1.1"\nid: search\npage:\n  id: search\n'
  const { before, files } = readWrittenFiles(`${page}=== content/sitemap.yaml\ndocumentType: sitemap\n`)
  assert.equal(before, '')
  assert.deepEqual(files.map(({ path }) => path), ['content/pages/search.yaml', 'content/sitemap.yaml'])
  assert.equal(files[0]!.content, page)
  assert.equal(readWrittenFiles('documentType: templates\nid: templates\n').files[0]!.path, 'content/templates.yaml')
  assert.deepEqual(readWrittenFiles('documentType: page\nspecVersion: "1.1"\nid: sea', { unfinished: true }).files, [])
  assert.deepEqual(readWrittenFiles('documentType: page\nspecVersion: "1.1"\n').files, [])
})
