import assert from 'node:assert/strict'
import test from 'node:test'
import { JSDOM } from 'jsdom'
import { act, createElement as h } from 'react'
import { createRoot } from 'react-dom/client'
import { VirtualTranscript } from '../src/components/primitives/VirtualTranscript'
import { TranscriptRowMemory, useTranscriptRowState } from '../src/components/primitives/transcript-row-state'

test('reader expansion and newest-row choices survive virtualization but reset with the conversation', async () => {
  const dom = new JSDOM('<!doctype html><div id="root"></div>')
  const previous = new Map<string, PropertyDescriptor | undefined>()
  for (const [name, value] of Object.entries({ window: dom.window, document: dom.window.document,
    navigator: dom.window.navigator, IS_REACT_ACT_ENVIRONMENT: true })) {
    previous.set(name, Object.getOwnPropertyDescriptor(globalThis, name))
    Object.defineProperty(globalThis, name, { configurable: true, value, writable: true })
  }
  const root = createRoot(dom.window.document.getElementById('root')!)
  const values = new Map<string, unknown>()
  const Row = ({ newest }: { newest: boolean }) => {
    const [whole] = useTranscriptRowState('shownWhole', newest)
    const [expanded, setExpanded] = useTranscriptRowState('expanded', false)
    return h('button', { onClick: () => setExpanded(true), 'data-whole': whole, 'data-expanded': expanded }, 'Expand')
  }
  const render = async (newest: boolean, memory = values) => act(async () => {
    root.render(h(TranscriptRowMemory.Provider, { value: { key: 'same-message', values: memory } }, h(Row, { newest })))
  })
  try {
    await render(true)
    await act(async () => { root.render(null) })
    await render(false)
    assert.equal(dom.window.document.querySelector('button')?.dataset.whole, 'true')
    await act(async () => { dom.window.document.querySelector('button')!.click() })
    await act(async () => { root.render(null) })
    await render(false)
    assert.equal(dom.window.document.querySelector('button')?.dataset.expanded, 'true')
    await act(async () => { root.render(null) })
    await render(false, new Map())
    assert.equal(dom.window.document.querySelector('button')?.dataset.whole, 'false')
    assert.equal(dom.window.document.querySelector('button')?.dataset.expanded, 'false')
  } finally {
    await act(async () => { root.unmount() })
    for (const [name, descriptor] of previous) {
      if (descriptor) Object.defineProperty(globalThis, name, descriptor)
      else Reflect.deleteProperty(globalThis, name)
    }
    dom.window.close()
  }
})


test('fixed conversation previews share rendering without virtualizer observers or page movement', async () => {
  const dom = new JSDOM('<!doctype html><div id="root"></div>')
  const previous = new Map<string, PropertyDescriptor | undefined>()
  for (const [name, value] of Object.entries({ window: dom.window, document: dom.window.document,
    navigator: dom.window.navigator, IS_REACT_ACT_ENVIRONMENT: true })) {
    previous.set(name, Object.getOwnPropertyDescriptor(globalThis, name))
    Object.defineProperty(globalThis, name, { configurable: true, value, writable: true })
  }
  const root = createRoot(dom.window.document.getElementById('root')!)
  const items = ['first', 'second', 'third']
  const render = () => h('div', { id: 'page', style: { overflowY: 'auto', height: 200 } },
    ...Array.from({ length: 3 }, (_, card) => h('article', { key: card },
      ...[items.slice(0, 1), items].map((rows, index) => h(VirtualTranscript<string>, {
        key: index, bounded: true, follow: false, initialPosition: 'preserve', scopeKey: `${card}:${index}`,
        items: rows, itemKey: (item) => item, renderItem: (item) => h('button', null, item),
      })))))
  try {
    // No ResizeObserver/measurement shims: bounded previews must never construct a virtualizer.
    await act(async () => { root.render(render()) })
    const page = dom.window.document.getElementById('page')!
    page.scrollTop = 120
    await act(async () => { root.render(render()) })
    assert.equal(page.scrollTop, 120)
    assert.equal(page.querySelectorAll('[data-bounded-transcript]').length, 6)
    assert.equal(page.querySelectorAll('[data-virtual-transcript]').length, 0)
    assert.equal(page.querySelectorAll('button').length, 12)
  } finally {
    await act(async () => { root.unmount() })
    for (const [name, descriptor] of previous) {
      if (descriptor) Object.defineProperty(globalThis, name, descriptor)
      else Reflect.deleteProperty(globalThis, name)
    }
    dom.window.close()
  }
})
