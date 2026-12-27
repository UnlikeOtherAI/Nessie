// Run the shipped drawing bundle without React Native, network, Node modules, or a session.
import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { readFileSync } from 'node:fs'
import vm from 'node:vm'

const resource = new URL('../ios/DrawingRenderer.generated.js', import.meta.url)
const context = vm.createContext({ crypto: { randomUUID } })
vm.runInContext('globalThis.structuredClone = value => JSON.parse(JSON.stringify(value))', context)
vm.runInContext(readFileSync(resource, 'utf8'), context)
const renderer = context.DrawingRenderer

const call = payload => JSON.parse(renderer.run(JSON.stringify(payload)))

const startedWebsite = call({
  screen: 's1',
  action: 'startDesign',
  kind: 'website',
  brief: 'Bakery storefront',
  name: '',
  title: 'Website',
  home: 'Home',
  language: 'en-GB',
})
assert.ok(startedWebsite.value?.title)
assert.match(startedWebsite.value?.body ?? '', /<!doctype html>/i)

const startedWireframe = call({
  screen: 's1',
  action: 'startDesign',
  kind: 'wireframe',
  brief: 'Checkout flow',
  name: '',
  title: 'Wireframe',
  home: 'Home',
  language: 'en-GB',
})
assert.ok(startedWireframe.value?.title)
assert.ok(startedWireframe.value?.body)

const htmlView = call({
  screen: 'h1',
  action: 'openHtml',
  id: 'index.html',
  source: '<html><body><h1>Hello</h1><p>World</p></body></html>',
  files: [],
  width: 390,
  height: 844,
  scale: 1,
})
assert.ok(htmlView.value?.document)

const left = call({ screen: 'h1', action: 'leave' })
assert.equal(left.value, null)

console.log('Verified DrawingRenderer.generated.js (startDesign website/wireframe, openHtml, leave).')
