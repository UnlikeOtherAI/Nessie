import assert from 'node:assert/strict'
import test from 'node:test'
import type { DrawnBox, DrawnDocument } from '@nessie/mobile-ui'
import { starterWireframe } from '../../../packages/schemas/src/wireframe-starter'
import { Cascade } from './services/drawing/cascade'
import { readHtml } from './services/drawing/html'
import { DrawingService } from './services/drawing/service'
import { WireframePlayer, type WireframeView } from './services/drawing/wireframe'
import { TICK, WireframeRuntime } from './services/drawing/wireframe-runtime'

const window = { width: 400, height: 800 }
const CSS = '.wf-overlay{display:none;position:fixed}.wf-overlay.wf-visible{display:block}.wf-selected{color:#ff0000}'

const runtimeOf = (html: string, now: () => number = () => 0) => new WireframeRuntime({
  document: readHtml(html), cascade: new Cascade([CSS], window), width: 400, window: 800, route: 'home',
  app: {}, page: {}, close: 'Close', leads: route => route === 'about',
}, now)

const boxesOf = (box: DrawnBox): DrawnBox[] => [box, ...(box.children ?? []).flatMap(boxesOf)]
const wordsOf = (box: DrawnBox): string => boxesOf(box).flatMap(item => item.runs ?? []).map(run => run.text).join(' ')

/** What a tap on the box with these words does. */
const actionOf = (document: DrawnDocument, words: string): string => {
  const boxes = [document.root, ...(document.layers ?? []).map(layer => layer.box)].flatMap(boxesOf)
  const found = boxes.find(box => box.action && (wordsOf(box).trim() === words || box.label === words))?.action
    ?? boxes.flatMap(box => box.runs ?? []).find(run => run.action && run.text.trim() === words)?.action
  assert.ok(found, `nothing to tap says ${words}`)
  return found
}

const attribute = (value: unknown): string => JSON.stringify(value).replace(/"/g, '&quot;')

test('a tap writes down what the wireframe remembers and shows it', () => {
  const steps = attribute([{ type: 'toggle', scope: 'page', stateKey: 'menu.open' }])
  const seen = attribute({ type: 'state_equals', scope: 'page', key: 'menu.open', equals: true })
  const runtime = runtimeOf(`<button data-wf-interactions="${steps}">Menu</button><p data-wf-visibility="${seen}">Open</p>`)
  assert.equal(wordsOf(runtime.draw().root).includes('Open'), false)
  runtime.act(actionOf(runtime.draw(), 'Menu'))
  assert.equal(wordsOf(runtime.draw().root).includes('Open'), true)
  runtime.act(actionOf(runtime.draw(), 'Menu'))
  assert.equal(wordsOf(runtime.draw().root).includes('Open'), false)
})

test('a route that leads nowhere is no button, and one that does is told to the app', () => {
  const runtime = runtimeOf('<a data-wf-route-target="about">About</a><a data-wf-route-target="gone">Gone</a>')
  const page = runtime.draw()
  assert.equal(runtime.act(actionOf(page, 'About')).route, 'about')
  const taps = boxesOf(page.root).flatMap(box => [box.action, ...(box.runs ?? []).map(run => run.action)])
    .filter(Boolean)
  assert.equal(taps.length, 1)
})

test('a layer opens over the page, closes on a tap beside it, and by itself when it says so', () => {
  let time = 1000
  const open = attribute([{ type: 'open_overlay', targetOverlay: 'note' }])
  const ways = attribute(['timeout', 'outside'])
  const runtime = runtimeOf(`<button data-wf-interactions="${open}">Show</button>
    <div id="note" class="wf-overlay" data-wf-overlay-type="toast" data-wf-overlay-dismiss="${ways}">Saved</div>`, () => time)
  assert.equal(runtime.draw().layers, undefined)
  assert.equal(runtime.act(actionOf(runtime.draw(), 'Show')).later, 3000)
  const layers = runtime.draw().layers ?? []
  assert.equal(layers.length, 2)
  assert.equal(layers[0]?.box.label, 'Close')
  runtime.act(layers[0]!.box.action!)
  assert.equal(runtime.draw().layers, undefined)
  runtime.act(actionOf(runtime.draw(), 'Show'))
  time += 3000
  runtime.act(TICK)
  assert.equal(runtime.draw().layers, undefined)
})

test('a field asks for its value, and a form says what stands in it', () => {
  const send = attribute([{ type: 'submit', formId: 'form' }])
  const runtime = runtimeOf(`<form id="form"><div id="name"><label>Name</label><input placeholder="Your name"></div></form>
    <button data-wf-interactions="${send}">Send</button>`)
  const field = boxesOf(runtime.draw().root).find(box => box.role === 'field')
  const { ask } = runtime.act(field!.action!)
  assert.deepEqual([ask?.label, ask?.value, ask?.kind], ['Name', '', 'text'])
  runtime.answer(ask!.key, 'Ada')
  assert.deepEqual(runtime.act(actionOf(runtime.draw(), 'Send')).notices, [{ kind: 'submitted', detail: '{"name":"Ada"}' }])
})

const body = JSON.stringify(starterWireframe({ title: 'Demo', home: 'Home', about: 'About us', footer: 'Footer' }))

test('a real package is drawn by the engine and its buttons lead to its pages', () => {
  const player = new WireframePlayer('Close')
  const view = player.open(body, [])
  assert.equal(view.path, 'content/pages/home.yaml')
  assert.equal(view.mode, 'card')
  assert.deepEqual(view.pages.map(page => page.path), ['content/pages/about.yaml', 'content/pages/home.yaml'])
  // The engine gives every page for the web this width, whatever the page itself asks for.
  assert.equal(view.document?.width, 1280)
  assert.match(wordsOf(view.document!.root), /Home[\s\S]*Footer/)
  assert.equal(player.act(actionOf(view.document!, 'About us'))?.page, 'content/pages/about.yaml')
})

test('a file that is no page shows its words, and a broken package says so', () => {
  const player = new WireframePlayer('Close')
  assert.match(player.open(body, [], 'content/sitemap.yaml').source ?? '', /defaultTemplate/)
  assert.equal(player.open('{"formatVersion":1}', []).invalid, true)
})

test('the service keeps one package for each screen until the screen is gone', async () => {
  const service = new DrawingService()
  const view = await service.run({ screen: 'one', action: 'openWireframe', body, siblings: [], close: 'Close' }) as WireframeView
  const name = actionOf(view.document!, 'About us')
  assert.ok(await service.run({ screen: 'one', action: 'act', name }))
  assert.equal(await service.run({ screen: 'two', action: 'act', name }), null)
  await service.run({ screen: 'one', action: 'leave' })
  assert.equal(await service.run({ screen: 'one', action: 'act', name }), null)
})

test('a new wireframe starts with the pages the web starts it with, and they can be drawn', async () => {
  const labels = { title: 'Demo', home: 'Home', about: 'About us', footer: 'Footer' }
  const started = await new DrawingService().run({ screen: '', action: 'startWireframe', ...labels }) as { body: string }
  assert.equal(started.body, body)
  assert.ok(new WireframePlayer('Close').open(started.body, []).document)
})
