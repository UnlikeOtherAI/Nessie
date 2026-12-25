import assert from 'node:assert/strict'
import test, { type TestContext } from 'node:test'
import { JSDOM } from 'jsdom'
import { freePictureName } from '../src/lib/design-picture'
import { createPageFollower, writtenLast } from '../src/components/features/knowledge/html/html-follow'
import { hasVisibleContent, headingBefore, isBlankPage, morphDocument } from '../src/components/features/knowledge/html/html-morph'
import { describePicked, HTML_PARTS, pickableAt } from '../src/components/features/knowledge/html/html-pick'
import { drawWireframeIcons } from '../src/components/features/knowledge/wireframe/wireframe-icons'
import { WIREFRAME_PARTS } from '../src/components/features/knowledge/wireframe/wireframe-parts'

/** The page as the frame holds it, with the globals the code reads from its own window. */
const page = (t: TestContext, body: string): Document => {
  const dom = new JSDOM(`<!doctype html><html><head></head><body>${body}</body></html>`)
  for (const name of ['document', 'DOMParser', 'Node', 'NodeFilter'] as const) {
    const before = Object.getOwnPropertyDescriptor(globalThis, name)
    Object.defineProperty(globalThis, name, { configurable: true, value: dom.window[name], writable: true })
    t.after(() => {
      if (before) Object.defineProperty(globalThis, name, before)
      else Reflect.deleteProperty(globalThis, name)
    })
  }
  return dom.window.document
}
const parse = (html: string): Document => new DOMParser().parseFromString(html, 'text/html')

test('a page turns into the next one and what did not change stays the same element', (t) => {
  const live = page(t, '<header>Shop</header><p id="a">One</p><footer><img src="x.png"></footer>')
  const picture = live.querySelector('img')
  const paragraph = live.querySelector('#a')
  const changed = morphDocument(live, parse('<header>Shop</header><p id="a">One more</p><section>New</section><footer><img src="x.png"></footer>'))
  assert.equal(live.body.innerHTML, '<header>Shop</header><p id="a">One more</p><section>New</section><footer><img src="x.png"></footer>')
  assert.equal(live.querySelector('img'), picture)
  assert.equal(live.querySelector('#a'), paragraph)
  assert.deepEqual(changed.map((element) => element.localName), ['p', 'section'])
})

test('a header put above the page and a section taken out move nothing else', (t) => {
  const live = page(t, '<div class="column"><p>One</p></div>\n<section id="b">Two</section><section id="c">Three</section>')
  const [column, third] = [live.querySelector('.column'), live.querySelector('#c')]
  const changed = morphDocument(live, parse('<div id="header">Shop</div>\n<div class="column"><p>One</p></div>\n<section id="c">Three!</section><footer>End</footer>'))
  assert.equal(live.body.innerHTML, '<div id="header">Shop</div>\n<div class="column"><p>One</p></div>\n<section id="c">Three!</section><footer>End</footer>')
  assert.equal(live.querySelector('.column'), column)
  assert.equal(live.querySelector('#c'), third)
  assert.deepEqual(changed.map((element) => element.id || element.localName), ['header', 'c', 'footer'])
})

test('any page turns into any other', (t) => {
  const live = page(t, '')
  const parts = ['<p>a</p>', '<p>b</p>', '<div id="x">c</div>', '<div class="k"><b>d</b></div>', 'text', '<!--e-->', '<ul><li>1</li><li>2</li></ul>', ' ']
  let seed = 7
  const next = () => { seed = (seed * 1_103_515_245 + 12_345) % 2_147_483_648; return seed }
  for (let round = 0; round < 300; round += 1) {
    const html = Array.from({ length: next() % 7 }, () => parts[next() % parts.length]).join('')
    const target = parse(html)
    morphDocument(live, target)
    assert.equal(live.body.innerHTML, target.body.innerHTML)
  }
})

test('attributes come and go, and a page that did not change reports nothing', (t) => {
  const live = page(t, '<a class="old" href="#x">Go</a>')
  assert.equal(morphDocument(live, parse('<a href="#y">Go</a>')).length, 1)
  assert.equal(live.body.innerHTML, '<a href="#y">Go</a>')
  assert.deepEqual(morphDocument(live, parse('<a href="#y">Go</a>')), [])
})

test('what a template holds changes with the page', (t) => {
  const live = page(t, '<p>One</p><template id="row"><li>Old</li></template>')
  const template = live.querySelector('template')
  const next = '<p>One</p><template id="row"><li>New</li></template>'
  morphDocument(live, parse(next))
  assert.equal(live.body.innerHTML, next)
  assert.equal(live.querySelector('template'), template)
})

test('a page its own script draws is not a blank page', (t) => {
  assert.equal(isBlankPage(page(t, '<style>p{}</style><div></div>').body), true)
  assert.equal(isBlankPage(page(t, '<p>Hi</p>').body), false)
  for (const own of ['<div id="root"></div><script>start()</script>', '<iframe src="map.html"></iframe>', '<audio src="a.mp3"></audio>']) {
    assert.equal(isBlankPage(page(t, own).body), false, own)
  }
})

test('styles and empty boxes are nothing a person would see', (t) => {
  assert.equal(hasVisibleContent(page(t, '<style>p{}</style><div> <span></span></div>').body), false)
  assert.equal(hasVisibleContent(page(t, '<div><hr></div>').body), true)
  assert.equal(hasVisibleContent(page(t, '<p>Čau</p>').body), true)
})

test('the part being written is named by the heading it stands under', (t) => {
  const live = page(t, '<h1>Bakery</h1><section><h2>Our\n  bread</h2><p id="p">Rye</p></section>')
  assert.equal(headingBefore(live.querySelector('#p')!), 'Our bread')
  assert.equal(headingBefore(live.querySelector('h1')!), 'Bakery')
  live.querySelector('section')!.insertAdjacentHTML('beforeend', '<h3>Large</h3><p id="price">€42</p>')
  assert.equal(headingBefore(live.querySelector('#price')!), 'Our bread', 'a card in a section does not name it')
  assert.equal(headingBefore(undefined), null)
})

test('the styles a section brings with it are not a place on the page to follow', (t) => {
  const live = page(t, '<section id="one"><p>Rye</p></section>')
  const next = (added: string) => morphDocument(live, parse(`<section id="one"><p>Rye</p></section>${added}`))
  assert.equal(writtenLast(next('<style>.two{color:red}</style>')), undefined)
  const touched = next('<style>.two{color:red}</style><section class="two"><h2>Hours</h2></section>')
  assert.ok(writtenLast(touched)?.closest('.two'), 'the words after them are')
})

test('a browser that scrolls by whole pixels is followed all the way back to the top', (t) => {
  const frames: (() => void)[] = []
  const root = { scrollHeight: 4_000 }
  const view = { CSSStyleSheet: class { replaceSync(): void { /* no styles here */ } }, innerHeight: 800, scrollY: 900,
    document: { documentElement: root }, location: { hash: '' },
    scrollTo: ({ top }: { top: number }) => { view.scrollY = Math.round(top) } }
  const before = globalThis.requestAnimationFrame
  globalThis.requestAnimationFrame = (step) => frames.push(() => step(0))
  t.after(() => { globalThis.requestAnimationFrame = before })
  const follower = createPageFollower(view as unknown as Window, () => assert.fail('nobody scrolled'))
  follower.toTop()
  let count = 0
  for (; frames.length && count < 200; count += 1) frames.shift()!()
  assert.equal(view.scrollY, 0)
  assert.ok(count < 60, `it takes ${count} frames and then rests`)
})

test('pointing at a word or a line of a drawing means the whole thing around it', (t) => {
  const live = page(t, '<h2>Our <em>best</em> bread</h2><button><svg><path d="M0 0"/></svg> Order</button>')
  assert.equal(pickableAt(live.querySelector('em'))?.localName, 'h2')
  assert.equal(pickableAt(live.querySelector('path'))?.localName, 'svg')
  assert.equal(pickableAt(live.body), null)
  assert.deepEqual(describePicked(live.querySelector('h2')!), { kind: 'heading', words: 'Our best bread' })
  assert.deepEqual(describePicked(live.querySelector('button')!), { kind: 'button', words: 'Order' })
  assert.deepEqual(describePicked(page(t, '<ul><li>R<b>y</b>e</li><li>White<br>loaf</li></ul>').querySelector('ul')!),
    { kind: 'list', words: 'Rye White loaf' })
  assert.equal(HTML_PARTS.written(live.querySelector('h2')!, (html) => html.toUpperCase()), '<H2>OUR <EM>BEST</EM> BREAD</H2>')
})

test('a wireframe is pointed at by its nodes and told to the designer in their own names', (t) => {
  const live = page(t, '<div id="order" class="wf-node wf-card"><div class="wf-card-title">Order</div><p>Today</p>'
    + '<div id="send" class="wf-node wf-button wf-primary"><span>Send & "go"</span></div></div>')
  const button = WIREFRAME_PARTS.at(live.querySelector('span'))!
  assert.equal(button.id, 'send')
  assert.deepEqual(WIREFRAME_PARTS.describe(button), { kind: 'button', words: 'Send & "go"' })
  assert.deepEqual(WIREFRAME_PARTS.describe(live.querySelector('#order')!), { kind: 'section', words: 'Order' })
  assert.equal(WIREFRAME_PARTS.written(button, String), '<node id="send" component="button">Send &amp; "go"</node>')
  assert.equal(WIREFRAME_PARTS.written(live.querySelector('#order')!, String),
    '<node id="order" component="card">Order Today Send &amp; "go"</node>')
})

test('icons are drawn into the page, and an unknown name still holds its place', (t) => {
  const live = page(t, '<i class="wf-icon-glyph fa-solid fa-cart-shopping"></i><i class="wf-icon-glyph fa-solid fa-nope"></i>'
    + '<i class="wf-icon-glyph fa-brands fa-github"></i>')
  const icon = (d: string) => ({ icon: [512, 512, [], 'f000', d] })
  drawWireframeIcons(live, { 'fa-solid': { faCartShopping: icon('M1 1'), faCircle: icon('M2 2') } })
  assert.deepEqual([...live.querySelectorAll('i')].map((glyph) => glyph.querySelector('path')?.getAttribute('d') ?? null),
    ['M1 1', 'M2 2', null])
})

test('a picture gets a plain name of its own in the folder', () => {
  const taken = new Set(['our-shop.jpg', 'our-shop-2.jpg'])
  assert.equal(freePictureName('Our Shop!.JPG', taken), 'our-shop-3.jpg')
  assert.equal(freePictureName('IMG_0042.png', taken), 'img-0042.png')
  assert.equal(freePictureName('???.webp', taken), 'picture.webp')
})
