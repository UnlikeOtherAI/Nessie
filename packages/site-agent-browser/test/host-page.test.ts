import assert from 'node:assert/strict'
import test from 'node:test'
import { watchSiteAgentPage } from '../src/host-page.js'

/** Actual URL/history wrappers with a controllable root observer; no rendered UI in the unit gate. */
const fixture = () => {
  const original = Object.getOwnPropertyDescriptor(globalThis, 'MutationObserver')
  let onMutation = () => {}, disconnected = false
  class Observer {
    constructor(callback: () => void) { onMutation = callback }
    observe() {}
    disconnect() { disconnected = true }
  }
  Object.defineProperty(globalThis, 'MutationObserver', { configurable: true, value: Observer })
  const location = new URL('https://host.example.test/page?queue=inbox&assistant=chat')
  const update = (_data: unknown, _title: string, next?: string | URL | null) => {
    if (next !== undefined && next !== null) location.href = new URL(String(next), location).href
  }
  const history = { pushState: update, replaceState: update }
  const window = Object.assign(new EventTarget(), { location, history })
  const document = Object.assign(new EventTarget(), { location, defaultView: window, body: {} }) as unknown as Document
  let root = {} as Element
  const roots = () => [root]
  return { document, history, location, roots, changedRoot: () => { root = {} as Element; onMutation() },
    restore: () => {
      if (original) Object.defineProperty(globalThis, 'MutationObserver', original)
      else Reflect.deleteProperty(globalThis, 'MutationObserver')
    }, disconnected: () => disconnected, originalUpdate: update }
}

test('the default SDK observes every URL change and restores its owned history wrappers', () => {
  const page = fixture()
  let retired = 0
  const stop = watchSiteAgentPage(page.document, page.roots, () => { retired++ })
  try {
    page.history.replaceState(null, '', '?queue=inbox')
    assert.equal(retired, 1, 'Generic hosts do not implicitly exempt a query key')
    page.history.replaceState(null, '', '?queue=inbox&assistant=chat')
    page.history.pushState(null, '', '?queue=later')
    page.history.pushState(null, '', '#different')
    page.history.pushState(null, '', '/other')
    assert.equal(retired, 5)
  } finally { stop(); page.restore() }
  assert.equal(page.history.pushState, page.originalUpdate)
  assert.equal(page.history.replaceState, page.originalUpdate)
  assert.equal(page.disconnected(), true)
})

test('a host-owned presentation projection still retires content URLs and visible overlay roots', () => {
  const page = fixture()
  let retired = 0
  const address = () => {
    const url = new URL(page.location)
    url.searchParams.delete('assistant')
    return url.href
  }
  const stop = watchSiteAgentPage(page.document, page.roots, () => { retired++ }, address)
  try {
    page.history.replaceState(null, '', '?queue=inbox')
    page.history.replaceState(null, '', '?queue=inbox&assistant=chat')
    assert.equal(retired, 0)
    page.history.replaceState(null, '', '?queue=later&assistant=chat')
    assert.equal(retired, 1)
    page.history.replaceState(null, '', '#other')
    page.history.pushState(null, '', '/projects')
    page.changedRoot()
    assert.equal(retired, 4)
  } finally { stop(); page.restore() }
})
