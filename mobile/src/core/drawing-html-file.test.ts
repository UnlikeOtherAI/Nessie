import assert from 'node:assert/strict'
import test from 'node:test'
import type { DrawnBox } from '@nessie/mobile-ui'
import { HtmlPage, type HtmlRequest } from './services/drawing/html-file'
import { resolveAddress, SpaceFiles, type SpaceFile } from './services/drawing/html-files'

const file = (id: string, title: string, parent?: string): SpaceFile =>
  ({ id, title, file: true, version: `${id}-1`, ...(parent ? { parent } : {}) })

const files: SpaceFile[] = [
  { id: 'site', title: 'site', file: false, version: '' },
  { id: 'img', title: 'img', parent: 'site', file: false, version: '' },
  file('index', 'index.html', 'site'), file('about', 'about us.html', 'site'), file('css', 'main.css', 'site'),
  file('more', 'more.css', 'img'), file('photo', 'photo.png', 'img'), file('logo', 'logo.svg', 'img'),
]

const request = (source: string, own: Partial<HtmlRequest> = {}): HtmlRequest =>
  ({ source, id: 'index', files, width: 390, height: 800, scale: 1, ...own })

const all = (box: DrawnBox): DrawnBox[] => [box, ...(box.children ?? []).flatMap(all)]
const words = (box: DrawnBox): string => all(box).flatMap(item => item.runs ?? []).map(run => run.text).join('|')

test('an address leads through the folders of the space and never out of it', () => {
  assert.deepEqual(resolveAddress('../a%20b.css?v=1#x', ['one', 'two']), ['one', 'a b.css'])
  assert.deepEqual(resolveAddress('/a.css', ['one']), ['a.css'])
  assert.deepEqual(resolveAddress('../../../a.css', ['one']), ['a.css'])
  for (const out of ['https://example.com/a.css', '//example.com/a.css', 'javascript:alert(1)', 'mailto:a@b.c', '']) {
    assert.equal(resolveAddress(out, []), null)
  }
  const space = new SpaceFiles(files)
  assert.equal(space.at('img/photo.png', ['site'])?.id, 'photo')
  assert.equal(space.at('img', ['site']), undefined)
  assert.equal(space.byId('img'), undefined)
})

test('stylesheets of the space are asked for once, with those they import', () => {
  const page = new HtmlPage()
  const first = page.open(request('<link rel="stylesheet" href="main.css"><p>Hello</p>'))
  assert.deepEqual(first, { wants: ['css'] })
  const second = page.give({ css: '@import "img/more.css"; p { background: url(img/photo.png) }' })
  assert.deepEqual(second.wants, ['more'])
  const third = page.give({ more: 'p { color: #112233; border-top: 1px solid red; background-image: url(photo.png) }' })
  assert.deepEqual(third.wants, [])
  const boxes = all(third.document!.root)
  assert.equal(boxes.flatMap(box => box.runs ?? [])[0]?.color, '#112233')
  assert.equal(boxes.find(box => box.picture)?.picture?.key, 'nessie-file:photo')
  // The same words are not read again when only the room changes.
  assert.deepEqual(page.open(request('<link rel="stylesheet" href="main.css"><p>Hello</p>', { width: 800 })).wants, [])
})

test('a stylesheet that cannot be read leaves the page readable, and a circle of imports ends', () => {
  const lost = new HtmlPage()
  lost.open(request('<link rel="stylesheet" href="main.css"><p>Hello</p>'))
  assert.equal(words(lost.give({ css: null }).document!.root), 'Hello')
  const round = new HtmlPage()
  round.open(request('<link rel="stylesheet" href="main.css"><p>Hello</p>'))
  round.give({ css: '@import "img/more.css";' })
  assert.equal(words(round.give({ more: '@import "../main.css";' }).document!.root), 'Hello')
})

test('nothing active and nothing from outside the space is drawn or asked for', () => {
  const { wants, document } = new HtmlPage().open(request(`
    <link rel="stylesheet" href="https://example.com/a.css"><base href="https://example.com/">
    <style>p { background: url(https://example.com/a.png) }</style>
    <script>document.write('no')</script><iframe src="about us.html">no</iframe>
    <img src="https://example.com/newsletter-stock/food/hero-2.png"><p onclick="no()">Yes</p><a href="https://example.com">Away</a>`))
  assert.deepEqual(wants, [])
  assert.equal(words(document!.root), 'Yes|Away')
  assert.equal(JSON.stringify(document).includes('example.com'), false)
  assert.equal(all(document!.root).flatMap(box => box.runs ?? []).some(run => run.action || run.underline), false)
})

test('drawings of the space are asked for as words', () => {
  const page = new HtmlPage()
  assert.deepEqual(page.open(request('<img src="img/logo.svg">')).wants, ['logo'])
  const svg = '<svg viewBox="0 0 10 10"><path d="M0 0h10"/></svg>'
  assert.equal(all(page.give({ logo: svg }).document!.root).find(box => box.drawing)?.drawing?.svg, svg)
})

test('a link leads to a place on the page or to a file beside it', () => {
  const page = new HtmlPage()
  const { document } = page.open(request(
    '<a href="#end">End</a> <a href="#top">Top</a> <a href="about%20us.html">About</a><h2 id="end">The end</h2>'))
  const actions = all(document!.root).flatMap(box => box.runs ?? []).map(run => run.action).filter(Boolean)
  assert.deepEqual(actions, ['at:end', 'at:top', 'page:about'])
  const end = page.act('at:end')?.reach
  assert.equal(all(document!.root).find(box => box.id === end)?.role, 'heading')
  assert.equal(page.act('at:top')?.reach, document!.root.id)
  assert.deepEqual(page.act('page:about'), { page: 'about' })
  assert.equal(page.act('at:nowhere'), null)
})

test('a link works as soon as the file it names is known', () => {
  const page = new HtmlPage()
  const source = '<a href="about%20us.html">About</a>'
  const linked = (own: SpaceFile[]) =>
    all(page.open(request(source, { files: own })).document!.root).some(box => box.runs?.some(run => run.action))
  assert.equal(linked([]), false)
  assert.equal(linked(files), true)
})

test('details open and close, and stay so when the room changes', () => {
  const page = new HtmlPage()
  const source = '<details><summary>More</summary><p>Inside</p></details>'
  const summary = all(page.open(request(source)).document!.root).find(box => box.role === 'button')
  assert.ok(summary?.action)
  assert.match(words(page.act(summary.action)!.document!.root), /Inside/)
  assert.match(words(page.open(request(source, { width: 800 })).document!.root), /Inside/)
  assert.doesNotMatch(words(page.act(summary.action)!.document!.root), /Inside/)
})

test('a designed page uses the stock pictures Nessie hosts, by name and from nowhere else', () => {
  const at = (origin: string) => `${origin}/newsletter-stock/food/hero-2.jpg`
  const { document } = new HtmlPage().open(request(
    `<style>section { background: url(${at('https://app.example')}) }</style><section>Bread</section>
    <img src="${at('https://other.example')}" alt="Bread">`))
  const keys = all(document!.root).flatMap(box => box.picture ? [box.picture.key] : [])
  assert.deepEqual([...new Set(keys)], ['nessie-stock:food/hero-2'])
  assert.equal(JSON.stringify(document).includes('example'), false)
})

test('a site of several pages in one file shows the one a link leads to', () => {
  const page = new HtmlPage()
  const { document } = page.open(request(`<style>
    body:not(:has(.page:target, .page :target)) .page ~ .page { display: none }
    body:has(.page:target, .page :target) .page:not(:target, :has(:target)) { display: none }
    </style><nav><a href="#menu">Menu</a></nav><main class="page" id="home">Welcome</main>
    <main class="page" id="menu">Prices</main>`))
  assert.match(words(document!.root), /Welcome/)
  assert.doesNotMatch(words(document!.root), /Prices/)
  const turn = page.act('at:menu')
  assert.ok(turn?.reach)
  assert.match(words(turn!.document!.root), /Prices/)
  assert.doesNotMatch(words(turn!.document!.root), /Welcome/)
})

test('the page says of itself that nothing stands on it yet', () => {
  const blank = '<!DOCTYPE html><html lang="en"><head><title>Bakery</title><style>body{margin:0}</style></head><body>\n</body></html>'
  assert.equal(new HtmlPage().open(request(blank)).blank, true)
  assert.equal(new HtmlPage().open(request(blank.replace('\n', '<p>Bread</p>'))).blank, undefined)
  assert.equal(new HtmlPage().open(request(blank.replace('\n', '<img src="img/photo.png">'))).blank, undefined)
})
