import assert from 'node:assert/strict'
import test, { type TestContext } from 'node:test'
import { JSDOM } from 'jsdom'
import {
  createHtmlAssetCache, createHtmlAssetReader, createInlineAssetCache, fileLinkedFrom, inlineHtmlAssets,
  sharedPageFiles,
} from '../src/components/features/knowledge/html-file-assets'
import { revealWritten } from '../src/components/features/knowledge/html/html-follow'
import { followPageLink, hiddenPageOf } from '../src/components/features/knowledge/html/html-links'
import type { KnowledgePageRecord } from '../src/facades/knowledge/hooks'

const withPage = (t: TestContext, body = ''): JSDOM => {
  const dom = new JSDOM(`<!doctype html><body>${body}</body>`, { url: 'https://frame.test/' })
  for (const name of ['document', 'DOMParser', 'FileReader', 'Blob'] as const) {
    const before = Object.getOwnPropertyDescriptor(globalThis, name)
    Object.defineProperty(globalThis, name, { configurable: true, value: dom.window[name], writable: true })
    t.after(() => {
      if (before) Object.defineProperty(globalThis, name, before)
      else Reflect.deleteProperty(globalThis, name)
    })
  }
  return dom
}

const item = (id: string, title: string, kind: 'file' | 'folder', parentPageId: string | null = null) =>
  ({ id, kind, parentPageId, title }) as KnowledgePageRecord

test('a link on a page finds the file it names among the page’s own folders', () => {
  const site = item('site', 'index.html', 'file', 'web')
  const pages = [item('web', 'Web site', 'folder'), site, item('menu', 'our menu.html', 'file', 'web'),
    item('more', 'more', 'folder', 'web'), item('cakes', 'cakes.html', 'file', 'more'),
    item('top', 'top.html', 'file')]
  const leads = (href: string) => fileLinkedFrom(site, pages, href)?.id ?? null
  assert.deepEqual(['our%20menu.html', './our menu.html#lunch', 'more/cakes.html', '../top.html'].map(leads),
    ['menu', 'menu', 'cakes', 'top'])
  for (const href of ['https://example.test/top.html', 'mailto:a@b.test', 'more', 'gone.html', '//other.test/top.html']) {
    assert.equal(leads(href), null, href)
  }
})

test('a shared page is given its own files and nothing above or beyond them', () => {
  const asked: string[] = []
  const files = sharedPageFiles(async (address) => { asked.push(address); return new Response('') })
  void files.find('img/a.png', files.root)?.load()
  assert.deepEqual(asked, ['img/a.png'], 'the file is asked for by the address the page wrote')
  for (const raw of ['/admin.png', 'https://example.test/a.png', '#menu', 'javascript:alert(1)']) {
    assert.equal(files.find(raw, files.root), null, raw)
  }
  const stylesheet = files.find('css/site.css', files.root)!
  assert.equal(files.find('bg.png', stylesheet.url), null, 'a file only a stylesheet names is not the page’s to ask for')
})

test('a page that runs its scripts carries its files inside it, each fetched once', async (t) => {
  withPage(t)
  const stored: Record<string, string> = {
    'site.css': 'h1{color:red}</style><p>', 'app.js': 'document.title = "</script>"', 'a.png': 'picture',
  }
  const asked: string[] = []
  const files = sharedPageFiles(async (address) => {
    asked.push(address)
    const body = stored[address]
    return { blob: async () => new Blob([body ?? '']), ok: body !== undefined } as Response
  })
  const reader = createHtmlAssetReader(files, createInlineAssetCache())
  // The browser's own Blob has `text`; the document library's does not.
  Object.assign(Blob.prototype, { text(this: Blob) {
    return new Promise((resolve) => {
      const file = new FileReader()
      file.onload = () => resolve(file.result)
      file.readAsText(this)
    })
  } })
  const html = await inlineHtmlAssets(`<link rel="stylesheet" href="site.css"><h1>Site</h1>
    <img src="a.png" srcset="b.png 2x"><div style="background:url(a.png)"></div><img src="gone.png"><script src="app.js" defer></script>`, reader)
  const page = new JSDOM(html).window.document
  assert.match(page.querySelector('style')!.textContent!, /^h1\{color:red\}/)
  assert.equal(page.querySelector('p'), null, 'a stylesheet cannot close its own element')
  assert.equal(page.querySelector('img')!.getAttribute('src'), 'data:application/octet-stream;base64,cGljdHVyZQ==')
  assert.equal(page.querySelector('img')!.hasAttribute('srcset'), false)
  assert.match(page.querySelector('div')!.getAttribute('style')!, /url\(data:/)
  assert.equal(page.querySelectorAll('img')[1]!.getAttribute('src'), 'gone.png')
  assert.equal(page.querySelector('link'), null)
  assert.ok([...page.scripts].some((script) => script.textContent!.includes('document.title')))
  assert.equal(asked.filter((address) => address === 'a.png').length, 1)
})

test('a hosted font comes from the app itself, whatever address of Nessie the page names, with the files it needs', async (t) => {
  withPage(t)
  const asked: string[] = []
  const before = globalThis.fetch
  t.after(() => { globalThis.fetch = before })
  globalThis.fetch = (async (address: string) => {
    asked.push(address)
    const css = '@font-face{font-family:Anton;src:url(anton/latin-1.woff2)}'
    return { blob: async () => new Blob([address.endsWith('.css') ? css : 'font']), ok: true } as Response
  }) as typeof fetch
  const files = sharedPageFiles(async (address) => { throw new Error(address) })
  const link = '<link rel="stylesheet" href="https://app.example.test/newsletter-fonts/anton.css">'
  const html = await inlineHtmlAssets(`${link}<link rel="stylesheet" href="https://other.test/newsletter-fonts/unknown.css">
    <h1>Site</h1>`, createHtmlAssetReader(files, createInlineAssetCache()))
  assert.deepEqual(asked, ['/newsletter-fonts/anton.css', '/newsletter-fonts/anton/latin-1.woff2'])
  assert.match(html, /<style>@font-face\{font-family:Anton;src:url\(data:[^)]*;base64,Zm9udA==\)\}<\/style>/)
  assert.match(html, /unknown\.css/, 'a family Nessie does not host is left as it was written')
})

test('scripts that wait for the page keep their order, whichever arrives first', async (t) => {
  withPage(t, '')
  const files = sharedPageFiles(async (address) => {
    if (address === 'data.js') await new Promise((resolve) => { setTimeout(resolve, 30) })
    return { blob: async () => new Blob([`/* ${address} */`]), ok: true } as Response
  })
  const html = await inlineHtmlAssets('<head><script defer src="data.js"></script><script defer src="app.js"></script></head><p>x</p>',
    createHtmlAssetReader(files, createInlineAssetCache()))
  const scripts = [...new JSDOM(html).window.document.scripts].map((script) => script.textContent!.slice(0, 14))
  assert.deepEqual(scripts.slice(0, 2), ['/* data.js */', '/* app.js */'])
})

test('a file that cannot be read is asked for once while the page is written, and again for the finished page', async (t) => {
  withPage(t, '')
  let asked = 0
  const files = sharedPageFiles(async () => { asked += 1; return { ok: false } as Response })
  const cache = createHtmlAssetCache()
  for (let word = 0; word < 5; word += 1) {
    const late: Promise<string | null>[] = []
    const reader = createHtmlAssetReader(files, cache, (task) => late.push(task))
    await reader.asset('film.mp4', reader.root)
    await Promise.all(late)
  }
  assert.equal(asked, 1)
  const reader = createHtmlAssetReader(files, cache)
  assert.equal(await reader.asset('film.mp4', reader.root), null)
  assert.equal(asked, 2)
})

test('a link to a part of the page goes there, and any other is handed on', (t) => {
  const { window } = withPage(t, '<main id="menu"></main>')
  const view = window as unknown as Window
  view.scrollTo = () => undefined
  const elsewhere: string[] = []
  for (const href of ['#menu', ' https://example.test ', 'about.html']) {
    followPageLink(view, href, (link) => elsewhere.push(link))
  }
  assert.equal(view.location.hash, '#menu')
  assert.deepEqual(elsewhere, ['https://example.test', 'about.html'])
})

test('a page inside the file that is not shown is known by its id', (t) => {
  const { window } = withPage(t, '<main id="about" style="display:none"><section id="team"><h2>Team</h2></section></main><p>Home</p>')
  const { document } = window
  assert.equal(hiddenPageOf(document.querySelector('h2')!), 'about')
  assert.equal(hiddenPageOf(document.querySelector('p')!), null)
})

test('what has just been written eases in once, and stays still for a person who asked for that', (t) => {
  const { window } = withPage(t, '<section><h2>One</h2></section><p>Two</p>')
  const moved: string[] = []
  window.Element.prototype.animate = function animate(this: Element) {
    moved.push(this.localName)
    return {} as Animation
  }
  const elements = [...window.document.body.querySelectorAll('*')]
  const known = new WeakSet<Element>()
  revealWritten(elements, known, false)
  assert.deepEqual(moved, ['section', 'p'], 'a section moves as a whole')
  revealWritten(elements, known, false)
  revealWritten(elements, new WeakSet(), true)
  assert.equal(moved.length, 2)
})
