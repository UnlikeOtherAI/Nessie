import assert from 'node:assert/strict'
import test from 'node:test'
import { JSDOM } from 'jsdom'
import { act, createElement as h, useRef } from 'react'
import { useSiteAgentCapabilities } from '../src/hooks/useSiteAgentCapabilities'
import { siteAgentCapabilities } from '../../packages/site-agent-browser/src/capability-registry'

test('a routed session or team change retires an identical hosted definition before its new callback is published', async () => {
  const dom = new JSDOM('<!doctype html><div id="root"></div>', { pretendToBeVisual: true })
  const previous = new Map<string, PropertyDescriptor | undefined>()
  for (const [key, value] of Object.entries({ window: dom.window, document: dom.window.document,
    HTMLElement: dom.window.HTMLElement, Event: dom.window.Event, IS_REACT_ACT_ENVIRONMENT: true })) {
    previous.set(key, Object.getOwnPropertyDescriptor(globalThis, key))
    Object.defineProperty(globalThis, key, { configurable: true, writable: true, value })
  }
  const { createRoot } = await import('react-dom/client')
  const root = createRoot(dom.window.document.getElementById('root')!)
  const Owner = ({ scope }: { scope: string }) => {
    const element = useRef<HTMLDivElement>(null)
    useSiteAgentCapabilities(element, [{ name: 'session_inspect', description: 'Read the current session.',
      inputSchema: { type: 'object', additionalProperties: false }, execute: () => ({ scope }) }], scope)
    return h('div', { ref: element })
  }
  try {
    await act(async () => { root.render(h(Owner, { scope: 'team-a/session-a' })) })
    const first = siteAgentCapabilities(dom.window.document)[0]!
    await act(async () => { root.render(h(Owner, { scope: 'team-a/session-b' })) })
    const second = siteAgentCapabilities(dom.window.document)[0]!
    assert.equal(first.signal.aborted, true)
    assert.notEqual(second.id, first.id)
    assert.equal(second.signal.aborted, false)
    await act(async () => { root.render(h(Owner, { scope: 'team-b/session-b' })) })
    const third = siteAgentCapabilities(dom.window.document)[0]!
    assert.equal(second.signal.aborted, true)
    assert.notEqual(third.id, second.id)
    assert.deepEqual(await third.definitions[0]!.execute({}, { signal: third.signal }), { scope: 'team-b/session-b' })
    await act(async () => { root.unmount() })
    assert.equal(third.signal.aborted, true)
    assert.equal(siteAgentCapabilities(dom.window.document).length, 0)
  } finally {
    await act(async () => { root.unmount() })
    dom.window.close()
    for (const [key, descriptor] of previous) {
      if (descriptor) Object.defineProperty(globalThis, key, descriptor)
      else Reflect.deleteProperty(globalThis, key)
    }
  }
})
