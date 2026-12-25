import assert from 'node:assert/strict'
import test from 'node:test'
import { withWebPageBase } from '@nessie/knowledge'
import { createHtmlDraftSource, createPackageDraftSource, type DraftFiles, type DraftSource } from './page-draft-source.js'

/** Writes the arguments a few characters at a time, applying every change as a reader does. */
const write = (source: DraftSource, args: unknown, files: DraftFiles, step = 7) => {
  const json = typeof args === 'string' ? args : JSON.stringify(args)
  const seen: string[] = []
  for (let at = 0; at < json.length; at += step) {
    source.push(json.slice(at, at + step))
    if (!source.target()) continue
    for (const splice of source.read(files)) {
      const text = files.get(splice.path) ?? ''
      files.set(splice.path, text.slice(0, splice.at) + splice.insert + text.slice(splice.at + splice.remove))
      seen.push(files.get(splice.path)!)
    }
  }
  return seen
}

test('a page written anew grows from nothing to exactly what will be saved', () => {
  const content = '<!doctype html>\n<h1>Čerstvý "chléb"</h1>\n<p>🥖</p>'
  const files: DraftFiles = new Map([[null, '']])
  const source = createHtmlDraftSource()
  const seen = write(source, { pageId: 'p1', content }, files, 3)
  assert.deepEqual(source.target(), { pageId: 'p1', mode: 'rewrite' })
  assert.equal(files.get(null), content)
  assert.ok(seen.length > 5)
  assert.ok(seen.every((text) => content.startsWith(text)))
})

test('a page is drawn with the shared style from the moment it names it, whatever piece the name came in', () => {
  const content = '<!doctype html><head><style id="base"></style><style>:root{--bg:#fff}</style></head><h1>Chléb</h1>'
  for (const step of [1, 2, 5, 11, 400]) {
    const files: DraftFiles = new Map([[null, '']])
    const seen = write(createHtmlDraftSource(), { content, pageId: 'p1' }, files, step)
    assert.equal(files.get(null), withWebPageBase(content))
    const heading = seen.find((text) => text.includes('<h1>'))
    assert.ok(heading?.includes('@layer base'), `in pieces of ${step}`)
  }
})

test('a picture is drawn from its address, in a new page and in a change, and never from half of it', (t) => {
  const before = process.env.NESSIE_NATIVE_ADMIN_PUBLIC_URL
  process.env.NESSIE_NATIVE_ADMIN_PUBLIC_URL = 'https://app.example.test'
  t.after(() => {
    if (before === undefined) delete process.env.NESSIE_NATIVE_ADMIN_PUBLIC_URL
    else process.env.NESSIE_NATIVE_ADMIN_PUBLIC_URL = before
  })
  const picture = (name: string) => `<img src="https://app.example.test/newsletter-stock/food/${name}.jpg">`
  for (const step of [1, 3, 8, 400]) {
    const files: DraftFiles = new Map([[null, '']])
    const seen = write(createHtmlDraftSource(), { content: '<img src="{pictures}food/hero-1.jpg"><style>p{', pageId: 'p1' }, files, step)
    assert.equal(files.get(null), `${picture('hero-1')}<style>p{`)
    seen.push(...write(createHtmlDraftSource(), { pageId: 'p1', edits: [
      { find: '{pictures}food/hero-1.jpg', replace: '{pictures}food/hero-2.jpg' }, { find: 'p{', replace: 'h1{' }] }, files, step))
    assert.equal(files.get(null), `${picture('hero-2')}<style>h1{`)
    assert.ok(seen.every((text) => !text.includes('{p')), `in pieces of ${step}`)
  }
})

test('a file nobody can name is passed over, and the files after it are drawn', () => {
  const files: DraftFiles = new Map([['content/sitemap.yaml', 'routes: []']])
  write(createPackageDraftSource(), { pageId: 'p1', files: '=== /content/pages/home.yaml\nid: home\n'
    + '=== content/../secret.yaml\nid: x\n=== content/pages/order.yaml\nid: order\n' }, files)
  assert.deepEqual([...files], [['content/sitemap.yaml', 'routes: []'], ['content/pages/order.yaml', 'id: order\n']])
})

test('an edit changes only its place, whichever order the arguments come in', () => {
  const before = '<h1>Shop</h1><p>Open daily.</p>'
  for (const args of [
    { pageId: 'p1', edits: [{ find: 'Shop', replace: 'Bakery' }, { find: 'daily', replace: 'every day' }] },
    { edits: [{ find: 'Shop', replace: 'Bakery' }, { find: 'daily', replace: 'every day' }], pageId: 'p1' },
  ]) {
    const files: DraftFiles = new Map([[null, before]])
    const source = createHtmlDraftSource()
    write(source, args, files)
    assert.equal(source.target()?.mode, 'edit')
    assert.equal(files.get(null), '<h1>Bakery</h1><p>Open every day.</p>')
  }
})

const pages = (): DraftFiles => new Map([['content/pages/home.yaml', 'name: Home\ncta: Buy\n'], ['content/sitemap.yaml', 'routes: []\n']])

test('package operations apply one after another, each to what the last one left', () => {
  const files = pages()
  const seen = write(createPackageDraftSource(), { pageId: 'p1', revision: 2, operations: [
    { type: 'write_file', path: 'content/pages/home.yaml', content: 'name: Harbour Bakery\ncta: Order\n' },
    { type: 'write_file', path: 'content/pages/order.yaml', content: 'name: Order\n' },
    { type: 'edit_file', path: 'content/pages/home.yaml', find: 'cta: Order', replace: 'cta: Order now' },
    { type: 'edit_file', path: 'content/sitemap.yaml', find: '[]', replace: '[home, order]' },
  ] }, files)
  assert.equal(files.get('content/pages/home.yaml'), 'name: Harbour Bakery\ncta: Order now\n')
  assert.equal(files.get('content/pages/order.yaml'), 'name: Order\n')
  assert.equal(files.get('content/sitemap.yaml'), 'routes: [home, order]\n')
  // The old page goes at once: the two are never mixed.
  assert.equal(seen[0], '')
})

const site = '=== content/pages/home.yaml\nname: Harbour Bakery\n=== content/pages/order.yaml\nname: Order\n'

test('whole files in one string are followed file by file, and changes within files come after them', () => {
  const files = pages()
  const seen: string[] = []
  const source = createPackageDraftSource()
  write(source, { pageId: 'p1', revision: 2, files: site,
    operations: [{ type: 'edit_file', path: 'content/pages/home.yaml', find: 'Harbour', replace: 'Quay' }] }, files, 5)
    .forEach((text) => seen.push(text))
  assert.equal(files.get('content/pages/home.yaml'), 'name: Quay Bakery\n')
  assert.equal(files.get('content/pages/order.yaml'), 'name: Order\n')
  assert.equal(files.get('content/sitemap.yaml'), 'routes: []\n')
  assert.ok(seen.includes('name: Harbour '), 'the first file is seen before it is whole')
  assert.ok(seen.every((text) => !text.includes('=')))
})

test('an operation the tool will refuse is passed over and the ones after it still show', () => {
  const files = pages()
  write(createPackageDraftSource(), { pageId: 'p1', revision: 2, operations: [
    { type: 'create_file', path: 'content/pages/home.yaml', content: 'lost' },
    { type: 'edit_file', path: 'content/pages/home.yaml', find: 'not there', replace: 'x' },
    { type: 'edit_file', path: 'content/pages/missing.yaml', find: 'a', replace: 'x' },
    { type: 'set_mode', mode: 'line' },
    { type: 'delete_file', path: 'content/sitemap.yaml' },
    { type: 'edit_file', path: 'content/pages/home.yaml', find: 'Buy', replace: 'Order' },
  ] }, files)
  assert.equal(files.get('content/pages/home.yaml'), 'name: Home\ncta: Order\n')
  assert.equal(files.get('content/sitemap.yaml'), 'routes: []\n')
  assert.equal(files.has('content/pages/missing.yaml'), false)
})

test('nothing is known about a call before it names a file, and its page may come last', () => {
  const source = createPackageDraftSource()
  source.push('{"pageId":"p1","operations":[{"type":"write_file","path":"content/pa')
  assert.equal(source.target(), null)
  source.push('ges/home.yaml"')
  assert.deepEqual(source.target(), { pageId: 'p1', mode: 'edit' })
  const whole = createPackageDraftSource()
  whole.push('{"pageId":"p1","files":"=== content/pages/ho')
  assert.equal(whole.target(), null)
  whole.push('me.yaml\\n')
  assert.deepEqual(whole.target(), { pageId: 'p1', mode: 'edit' })
  const textFirst = createPackageDraftSource()
  textFirst.push('{"files":"=== content/pages/home.yaml\\nid: home\\n')
  assert.deepEqual(textFirst.target(), { pageId: null, mode: 'edit' })
  textFirst.push('","pageId":"p1"')
  assert.deepEqual(textFirst.target(), { pageId: 'p1', mode: 'edit' })
})

test('arguments the parser would read differently stop the preview', () => {
  const source = createPackageDraftSource()
  source.push('{"pageId":"p1","operations":[{"path":"content/a.yaml","path":"content/b.yaml"')
  assert.equal(source.failed(), true)
})
