import assert from 'node:assert/strict'
import test, { type TestContext } from 'node:test'
import { JSDOM } from 'jsdom'
import { createHtmlAssetCache } from '../src/components/features/knowledge/html-file-assets'
import { prepareHtmlFile, replaceHtmlBody } from '../src/components/features/knowledge/html-file-document'
import type { KnowledgePageRecord } from '../src/facades/knowledge/hooks'

// The live preview prepares the same HTML file again after every edit. These
// cases pin what that costs and what a save must still get back: one fetch per
// linked file, however many previews; the original scripts, handlers and links
// in what `restore` returns; and no object URL left behind once a viewer goes.

const folder = { id: 'folder', title: 'assets', kind: 'folder', parentPageId: null } as KnowledgePageRecord
const stylesheet = {
  id: 'css', title: 'report.css', kind: 'file', parentPageId: 'folder',
  latestVersion: { id: 'css-1', attachmentId: 'css-attachment' },
} as KnowledgePageRecord
const logo = {
  id: 'logo', title: 'logo.svg', kind: 'file', parentPageId: null,
  latestVersion: { id: 'logo-1', attachmentId: 'logo-attachment' },
} as KnowledgePageRecord
const report = {
  id: 'report', title: 'report.html', kind: 'file', parentPageId: null,
  latestVersion: { id: 'html-1', attachmentId: 'html-attachment' },
} as KnowledgePageRecord
const pages = [folder, stylesheet, logo, report]

const source = (text: string) => '<!DOCTYPE html><html><head><title>Report</title>'
  + '<link rel="stylesheet" href="assets/report.css"><script>window.top.stolen = 1</script></head>'
  + `<body><img src="logo.svg" alt=""><p>${text}</p><button onclick="count()">Count</button>`
  + '<script>function count() {}</script></body></html>'

type Served = { body: string; status?: number; type: string }

const browser = (t: TestContext, serve: (url: string) => Served) => {
  const dom = new JSDOM('<!doctype html>', { url: 'https://app.example' })
  for (const [key, value] of Object.entries({
    document: dom.window.document, DOMParser: dom.window.DOMParser, NodeFilter: dom.window.NodeFilter,
  })) {
    const previous = Object.getOwnPropertyDescriptor(globalThis, key)
    Object.defineProperty(globalThis, key, { configurable: true, writable: true, value })
    t.after(() => {
      if (previous) Object.defineProperty(globalThis, key, previous)
      else delete (globalThis as Record<string, unknown>)[key]
    })
  }
  const requests: string[] = []
  const urls: string[] = []
  const revoked: string[] = []
  t.mock.method(globalThis, 'fetch', async (input: unknown) => {
    const url = String(input)
    requests.push(url)
    const { body, status = 200, type } = serve(url)
    return new Response(body, { headers: { 'content-type': type }, status })
  })
  t.mock.method(URL, 'createObjectURL', () => {
    const url = `blob:fixture-${urls.length + 1}`
    urls.push(url)
    return url
  })
  t.mock.method(URL, 'revokeObjectURL', (url: string) => { revoked.push(url) })
  return { dom, requests, revoked, urls }
}

const files = (url: string): Served => url.includes('/css-1/')
  ? { body: 'h1 { background: url("../logo.svg") }', type: 'text/css' }
  : { body: '<svg xmlns="http://www.w3.org/2000/svg"/>', type: 'image/svg+xml' }

test('an edited document is previewed again without fetching its linked files again', async (t) => {
  const { requests, urls } = browser(t, files)
  const cache = createHtmlAssetCache()

  const first = await prepareHtmlFile(source('Original'), report, pages, 'token', cache)
  const second = await prepareHtmlFile(source('Edited'), report, pages, 'token', cache)

  assert.equal(requests.length, 2, 'the stylesheet and the picture, once each')
  assert.equal(urls.length, 2)
  assert.equal(first.source, source('Original'))
  assert.match(second.html, /<p>Edited<\/p>/)
  for (const url of urls) assert.ok(first.html.includes(url) && second.html.includes(url), `${url} serves both`)
  assert.doesNotMatch(second.html, /<script|onclick|stolen/, 'nothing the file could run reaches the preview')
  assert.match(second.html, /Content-Security-Policy/)
})

test('a page edit is saved with the original scripts, handlers and links put back', async (t) => {
  const { dom } = browser(t, files)
  const prepared = await prepareHtmlFile(source('Original'), report, pages, 'token', createHtmlAssetCache())
  const shown = new dom.window.DOMParser().parseFromString(prepared.html, 'text/html')
  shown.querySelector('p')!.textContent = 'Typed on the page'

  const restored = prepared.restore(shown.body.innerHTML)

  assert.match(restored, /<p>Typed on the page<\/p>/)
  assert.match(restored, /<img src="logo\.svg" alt="">/)
  assert.match(restored, /<button onclick="count\(\)">Count<\/button>/)
  assert.match(restored, /<script>function count\(\) \{\}<\/script>/)
  assert.doesNotMatch(restored, /blob:|data-nessie-original/)
})

test('a linked file that could not be read is asked for again by the next preview', async (t) => {
  let failing = true
  const { requests, urls } = browser(t, (url) => (failing && url.includes('/logo-1/')
    ? { body: '', status: 503, type: 'text/plain' } : files(url)))
  const cache = createHtmlAssetCache()

  const first = await prepareHtmlFile(source('Original'), report, pages, 'token', cache)
  assert.doesNotMatch(first.html, /<img[^>]* src=/, 'an unread picture stays unavailable')
  failing = false
  const second = await prepareHtmlFile(source('Original'), report, pages, 'token', cache)

  assert.match(second.html, /<img alt="" [^>]*src="blob:fixture-/)
  assert.ok(requests.filter((url) => url.includes('/logo-1/')).length >= 2)
  assert.equal(requests.filter((url) => url.includes('/css-1/')).length, 1)
  assert.equal(urls.length, 2)
})

test('a viewer that has gone revokes its object URLs and keeps no late arrivals', async (t) => {
  const { revoked, urls } = browser(t, files)
  const cache = createHtmlAssetCache()
  await prepareHtmlFile(source('Original'), report, pages, 'token', cache)

  cache.release()

  assert.deepEqual(revoked, urls)
  assert.equal(cache.keep(new Blob(['late']), 'late.png'), null)
  assert.equal(urls.length, 2, 'no object URL is made for a file that arrives after the viewer left')
})

// What a browser hands back for the body of `html`, as the viewer's frame does.
const bodyOf = (dom: JSDOM, html: string) =>
  new dom.window.DOMParser().parseFromString(html, 'text/html').body.innerHTML

const written = [
  '<!doctype html>',
  "<html lang='en'>",
  '  <head>',
  "    <meta charset='utf-8'>",
  '    <title>Report</title>',
  '  </head>',
  '  <body class="page">',
  '    <h1>Report title</h1>',
  '    <p>Original text</p>',
  '  </body>',
  '</html>',
  '',
].join('\n')

test('a page edit changes its own text and leaves every other byte of the file as written', (t) => {
  const { dom } = browser(t, files)
  const edited = bodyOf(dom, written).replace('Original text', 'Edited on the page')

  assert.equal(replaceHtmlBody(written, edited), written.replace('Original text', 'Edited on the page'))
})

test('a file with Windows line endings keeps them through a page edit', (t) => {
  const { dom } = browser(t, files)
  const windows = written.replaceAll('\n', '\r\n')
  const edited = bodyOf(dom, windows).replace('Original text', 'Edited on the page')

  assert.equal(replaceHtmlBody(windows, edited), windows.replace('Original text', 'Edited on the page'))
})

test('a file whose body cannot be found in its text is still saved whole and correct', (t) => {
  const { dom } = browser(t, files)
  // No body tags at all, and a script that only mentions one.
  const loose = '<title>Loose</title><script>var tag = "<body>"</script><p>Original text</p>'
  const edited = bodyOf(dom, loose).replace('Original text', 'Edited on the page')

  const saved = new dom.window.DOMParser().parseFromString(replaceHtmlBody(loose, edited), 'text/html')

  assert.equal(saved.body.innerHTML, '<p>Edited on the page</p>')
  assert.equal(saved.title, 'Loose')
  assert.equal(saved.querySelector('script')?.textContent, 'var tag = "<body>"')
})
