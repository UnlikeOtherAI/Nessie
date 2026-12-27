import assert from 'node:assert/strict'
import test from 'node:test'

import { JSDOM } from 'jsdom'

const dom = new JSDOM('<!doctype html><html><body></body></html>', {
  pretendToBeVisual: true,
  url: 'http://localhost/',
})
const globals = {
  document: dom.window.document,
  Element: dom.window.Element,
  Event: dom.window.Event,
  HTMLElement: dom.window.HTMLElement,
  IS_REACT_ACT_ENVIRONMENT: true,
  KeyboardEvent: dom.window.KeyboardEvent,
  navigator: dom.window.navigator,
  window: dom.window,
}

const installDom = () => {
  const previous = new Map<string, PropertyDescriptor | undefined>()
  for (const [key, value] of Object.entries(globals)) {
    previous.set(key, Object.getOwnPropertyDescriptor(globalThis, key))
    Object.defineProperty(globalThis, key, { configurable: true, value, writable: true })
  }
  return () => {
    for (const [key, descriptor] of previous) {
      if (descriptor) Object.defineProperty(globalThis, key, descriptor)
      else Reflect.deleteProperty(globalThis, key)
    }
  }
}

const restoreImportGlobals = installDom()
const React = await import('react')
const { act, createElement: h } = React
const { createRoot } = await import('react-dom/client')
const { useFinderKeyboard } = await import(
  '../src/components/features/knowledge/finder/useFinderKeyboard'
)
restoreImportGlobals()

const mount = (t: test.TestContext) => {
  const restoreDom = installDom()
  const container = dom.window.document.createElement('div')
  dom.window.document.body.appendChild(container)
  const root = createRoot(container)
  t.after(() => {
    act(() => { root.unmount() })
    container.remove()
    restoreDom()
  })
  let made = 0
  const Row = () => {
    const onKeyDown = useFinderKeyboard({
      columnKey: 'column',
      dispatch: () => undefined,
      isFolder: () => false,
      onNewFolder: () => { made += 1 },
      onOpen: () => undefined,
      order: ['one'],
      selectedIds: [],
      titleOf: () => 'Team notes',
    })
    return h('button', { onKeyDown: (event) => onKeyDown(event, 'one'), type: 'button' }, 'row')
  }
  act(() => { root.render(h(Row)) })
  const row = container.querySelector('button') as HTMLButtonElement
  return {
    foldersMade: () => made,
    press: (init: KeyboardEventInit) => {
      act(() => {
        row.dispatchEvent(new dom.window.KeyboardEvent('keydown', { bubbles: true, cancelable: true, ...init }))
      })
    },
  }
}

test('Shift+N makes a new folder', (t) => {
  const row = mount(t)
  row.press({ key: 'N', shiftKey: true })
  assert.equal(row.foldersMade(), 1)
})

test('the chord a browser keeps for private browsing is left alone', (t) => {
  const row = mount(t)
  row.press({ ctrlKey: true, key: 'N', shiftKey: true })
  row.press({ key: 'N', metaKey: true, shiftKey: true })
  assert.equal(row.foldersMade(), 0)
})

test('a capital N inside a name being typed makes no folder', (t) => {
  const row = mount(t)
  row.press({ key: 'T', shiftKey: true })
  row.press({ key: 'N', shiftKey: true })
  assert.equal(row.foldersMade(), 0)
})
