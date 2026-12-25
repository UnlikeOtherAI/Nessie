import assert from 'node:assert/strict'
import test from 'node:test'
import { JSDOM } from 'jsdom'
import * as React from 'react'
import { createRoot } from 'react-dom/client'
import { useSeenInViewport } from '../src/hooks/useSeenInViewport.js'

test('an inbox card mounts on approach or focus and keeps its draft when it leaves the pane', async () => {
  const dom = new JSDOM('<div id="app"></div>')
  const { document } = dom.window
  const names = ['window', 'document', 'IntersectionObserver', 'IS_REACT_ACT_ENVIRONMENT']
  const saved = new Map(names.map(name => [name, Object.getOwnPropertyDescriptor(globalThis, name)]))
  const watching = new Map<string, (visible: boolean) => void>()
  class Observer {
    private id = ''
    constructor(private report: (entries: { isIntersecting: boolean }[]) => void,
      private options: IntersectionObserverInit) {}
    observe(element: Element) {
      assert.equal(this.options.root, document.getElementById('pane'))
      assert.equal(this.options.rootMargin, '300px 0px')
      this.id = element.id
      watching.set(this.id, visible => this.report([{ isIntersecting: visible }]))
    }
    disconnect() { watching.delete(this.id) }
  }
  Object.assign(globalThis, { window: dom.window, document, IS_REACT_ACT_ENVIRONMENT: true,
    IntersectionObserver: Observer })
  const pane = React.createRef<HTMLDivElement>()
  const Card = ({ id }: { id: string }) => {
    const [ref, seen, reveal, nearby] = useSeenInViewport<HTMLElement>({
      initiallySeen: id === 'first', root: pane, rootMargin: '300px 0px',
      trackVisibility: id === 'preview',
    })
    return <article id={id} ref={ref} onFocusCapture={reveal} data-nearby={nearby}>
      <button>{id}</button>{seen ? <textarea /> : null}
    </article>
  }
  const root = createRoot(document.getElementById('app')!)
  try {
    await React.act(async () => root.render(<div id="pane" ref={pane}>
      <Card id="first" /><Card id="near" /><Card id="distant" />
    </div>))
    assert.equal(document.querySelectorAll('textarea').length, 1)
    assert.deepEqual([...watching.keys()], ['near', 'distant'])
    const intersect = watching.get('near')!
    await React.act(async () => intersect(false))
    assert.equal(document.querySelector('#near textarea'), null)
    await React.act(async () => intersect(true))
    const editor = document.querySelector<HTMLTextAreaElement>('#near textarea')!
    editor.value = 'Plan for Friday'
    assert.deepEqual([...watching.keys()], ['distant'])
    await React.act(async () => document.querySelector<HTMLButtonElement>('#distant button')!.focus())
    assert.equal(document.querySelectorAll('textarea').length, 3)
    assert.equal(watching.size, 0)
    await React.act(async () => intersect(false))
    assert.equal(document.querySelector<HTMLTextAreaElement>('#near textarea')!.value, 'Plan for Friday')
    await React.act(async () => root.render(<div id="pane" ref={pane}><Card key="preview" id="preview" /></div>))
    const preview = document.getElementById('preview')!
    const show = watching.get('preview')!
    await React.act(async () => show(true))
    assert.equal(preview.dataset.nearby, 'true')
    const canvas = preview.querySelector('textarea')
    assert.ok(canvas)
    await React.act(async () => show(false))
    assert.equal(preview.dataset.nearby, 'false')
    assert.equal(preview.querySelector('textarea'), canvas, 'leaving the viewport pauses reads without remounting')
    await React.act(async () => preview.querySelector('button')!.focus())
    assert.equal(preview.dataset.nearby, 'true')
    Reflect.deleteProperty(globalThis, 'IntersectionObserver')
    await React.act(async () => root.render(<Card id="unsupported" />))
    assert.ok(document.querySelector('#unsupported textarea'))
  } finally {
    await React.act(async () => root.unmount())
    dom.window.close()
    for (const name of names) {
      const descriptor = saved.get(name)
      if (descriptor) Object.defineProperty(globalThis, name, descriptor)
      else Reflect.deleteProperty(globalThis, name)
    }
  }
})
