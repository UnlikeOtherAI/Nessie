import assert from 'node:assert/strict'
import test from 'node:test'
import { JSDOM } from 'jsdom'
import type { KnowledgeSelectedRoot } from '../src/components/features/knowledge/useKnowledgeNavigation'

const dom = new JSDOM('<!doctype html><html><body></body></html>', { pretendToBeVisual: true })
const React = await import('react')
const { act, createElement: h, useCallback, useState } = React
const { createRoot } = await import('react-dom/client')
const { useKnowledgeRootDirectory } = await import('../src/components/features/knowledge/useKnowledgeRootDirectory')

;(globalThis as typeof globalThis & { React: typeof React }).React = React

test('Knowledge entry and Back clear old selection while an async page intent survives', async () => {
  const globals = {
    document: dom.window.document, window: dom.window, navigator: dom.window.navigator,
    IS_REACT_ACT_ENVIRONMENT: true,
  }
  const previous = new Map<string, PropertyDescriptor | undefined>()
  for (const [key, value] of Object.entries(globals)) {
    previous.set(key, Object.getOwnPropertyDescriptor(globalThis, key))
    Object.defineProperty(globalThis, key, { configurable: true, value, writable: true })
  }
  const container = dom.window.document.createElement('div')
  dom.window.document.body.appendChild(container)
  const root = createRoot(container)
  let selectHome: ((spaceId: string) => void) | undefined
  let resets = 0
  const Probe = ({ pathname, covered = false }: { pathname: string; covered?: boolean }) => {
    const [selectedRoot, setSelectedRoot] = useState<KnowledgeSelectedRoot>({ kind: 'space', spaceId: 'old' })
    selectHome = (spaceId) => setSelectedRoot({ kind: 'space', spaceId })
    const selectVirtual = useCallback(() => { resets += 1; setSelectedRoot(null) }, [])
    useKnowledgeRootDirectory({ pathname, routeCovered: covered, selectedRoot, selectVirtual })
    return h('output', null, JSON.stringify(selectedRoot))
  }
  const render = async (pathname: string, covered = false) => {
    await act(async () => root.render(h(Probe, { pathname, covered })))
  }
  try {
    await render('/knowledge-base/agents/agent-1')
    assert.match(container.textContent ?? '', /old/)
    await render('/knowledge-base')
    assert.equal(container.textContent, 'null')
    assert.equal(resets, 1)
    // The authorized asynchronous lookup selects its home after directory entry.
    await act(async () => { await Promise.resolve(); selectHome?.('linked-home') })
    await render('/knowledge-base')
    assert.match(container.textContent ?? '', /linked-home/)
    assert.equal(resets, 1)
    // Back to the directory from another address is a fresh entry.
    await render('/knowledge-base/spaces/linked-home')
    await render('/knowledge-base')
    assert.equal(container.textContent, 'null')
    assert.equal(resets, 2)
    // A retained covered root becomes a fresh entry when it is revealed.
    await render('/knowledge-base', true)
    await act(async () => selectHome?.('covered-home'))
    await render('/knowledge-base')
    assert.equal(container.textContent, 'null')
    assert.equal(resets, 3)
  } finally {
    await act(async () => root.unmount())
    container.remove()
    for (const [key, descriptor] of previous) {
      if (descriptor) Object.defineProperty(globalThis, key, descriptor)
      else Reflect.deleteProperty(globalThis, key)
    }
  }
})
