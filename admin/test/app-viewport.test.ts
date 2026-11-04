import assert from 'node:assert/strict'
import test from 'node:test'
import { JSDOM } from 'jsdom'
import { APP_HEIGHT_PROPERTY, APP_TOP_PROPERTY, attachAppViewport } from '../src/navigation/app-viewport'

const harness = () => {
  const { window } = new JSDOM('<!doctype html><html><body></body></html>')
  const viewport = Object.assign(new window.EventTarget(), { height: 800, offsetTop: 0, scale: 1 })
  Object.defineProperty(window, 'visualViewport', { value: viewport })
  const style = window.document.documentElement.style
  return {
    attach: () => attachAppViewport(window as unknown as Window),
    bounds: () => [style.getPropertyValue(APP_TOP_PROPERTY), style.getPropertyValue(APP_HEIGHT_PROPERTY)],
    fire: (type = 'resize') => viewport.dispatchEvent(new window.Event(type)),
    style, viewport, window,
  }
}

test('repeated keyboard opens, pans and closes replace the shell bounds without accumulating a gap', () => {
  const h = harness()
  const detach = h.attach()
  for (let cycle = 0; cycle < 3; cycle += 1) {
    h.viewport.height = 480
    h.fire()
    assert.deepEqual(h.bounds(), ['0px', '480px'])
    h.viewport.offsetTop = 64
    h.fire('scroll')
    assert.deepEqual(h.bounds(), ['64px', '480px'])
    // Safari may report the closing height and reset its pan separately.
    h.viewport.height = 800
    h.fire()
    assert.deepEqual(h.bounds(), ['64px', '800px'])
    h.viewport.offsetTop = 0
    h.fire('scroll')
    assert.deepEqual(h.bounds(), ['0px', '800px'])
  }
  detach()
  h.window.close()
})

test('browser chrome and fractional geometry fit exactly, without a keyboard-height threshold', () => {
  const h = harness()
  const detach = h.attach()
  h.viewport.height = 740.5
  h.viewport.offsetTop = 0.25
  h.fire()
  assert.deepEqual(h.bounds(), ['0.25px', '740.5px'])
  detach()
  h.window.close()
})

test('a native frame resize uses the resulting viewport height once', () => {
  const h = harness()
  const detach = h.attach()
  Object.defineProperty(h.window, 'innerHeight', { value: 460 })
  h.viewport.height = 460
  h.window.dispatchEvent(new h.window.Event('resize'))
  assert.deepEqual(h.bounds(), ['0px', '460px'])
  detach()
  h.window.close()
})

test('pinch zoom and a transient empty viewport do not resize or reposition the shell', () => {
  const h = harness()
  const detach = h.attach()
  Object.assign(h.viewport, { height: 400, offsetTop: 120, scale: 2 })
  h.fire()
  h.fire('scroll')
  assert.deepEqual(h.bounds(), ['0px', '800px'])
  Object.assign(h.viewport, { height: 0, offsetTop: 0, scale: 1 })
  h.fire()
  assert.deepEqual(h.bounds(), ['0px', '800px'])
  Object.assign(h.viewport, { height: 800, offsetTop: 0, scale: 1 })
  h.fire()
  assert.deepEqual(h.bounds(), ['0px', '800px'])
  detach()
  h.window.close()
})

test('leaving the authenticated shell restores CSS defaults and detaches every listener', () => {
  const h = harness()
  const detach = h.attach()
  detach()
  h.viewport.height = 400
  h.fire()
  h.fire('scroll')
  h.window.dispatchEvent(new h.window.Event('resize'))
  assert.deepEqual(h.bounds(), ['', ''])
  h.window.close()
})

test('the iOS native shell owns the viewport, so a floating keyboard never resizes or pans the page', () => {
  const h = harness()
  Object.assign(h.window, { ReactNativeWebView: {}, __nessieNativeShell: { platform: 'ios' } })
  const detach = h.attach()
  Object.assign(h.viewport, { height: 480, offsetTop: 64 })
  h.fire()
  h.fire('scroll')
  assert.deepEqual(h.bounds(), ['', ''])
  detach()
  h.window.close()
})

test('the Android native shell still fits the page to its visible viewport', () => {
  const h = harness()
  Object.assign(h.window, { ReactNativeWebView: {}, __nessieNativeShell: { platform: 'android' } })
  const detach = h.attach()
  assert.deepEqual(h.bounds(), ['0px', '800px'])
  detach()
  h.window.close()
})

test('without visualViewport the CSS viewport sizing remains in charge', () => {
  const { window } = new JSDOM('<!doctype html><html><body></body></html>')
  const detach = attachAppViewport(window as unknown as Window)
  assert.equal(window.document.documentElement.style.length, 0)
  detach()
  window.close()
})
