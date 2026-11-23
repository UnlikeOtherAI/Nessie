import assert from 'node:assert/strict'
import test from 'node:test'
import { JSDOM } from 'jsdom'

// docs/standards/admin/first-load.md: a surface that shows itself through its
// own `open` prop is rendered from its first opening onwards — not only while
// open — so its close motion plays and what was typed in it is still there the
// next time.

const withDom = async (run: (dom: JSDOM) => Promise<void>): Promise<void> => {
  const dom = new JSDOM('<!doctype html><html><body></body></html>', { url: 'https://app.example/' })
  const values = {
    document: dom.window.document,
    HTMLElement: dom.window.HTMLElement,
    IS_REACT_ACT_ENVIRONMENT: true,
    navigator: dom.window.navigator,
    window: dom.window,
  }
  const previous = new Map<string, PropertyDescriptor | undefined>()
  for (const [key, value] of Object.entries(values)) {
    previous.set(key, Object.getOwnPropertyDescriptor(globalThis, key))
    Object.defineProperty(globalThis, key, { configurable: true, value, writable: true })
  }
  try {
    await run(dom)
  } finally {
    for (const [key, descriptor] of previous) {
      if (descriptor) Object.defineProperty(globalThis, key, descriptor)
      else delete (globalThis as Record<string, unknown>)[key]
    }
    dom.window.close()
  }
}

const harness = async (dom: JSDOM) => {
  const { act, createElement: h } = await import('react')
  const { createRoot } = await import('react-dom/client')
  const { useOpenedOnce } = await import('../src/hooks/useOpenedOnce')

  const readings: boolean[] = []
  const Probe = ({ open }: { open: boolean }) => {
    readings.push(useOpenedOnce(open))
    return null
  }
  const root = createRoot(dom.window.document.body.appendChild(dom.window.document.createElement('div')))
  const draw = async (open: boolean) => { await act(async () => root.render(h(Probe, { open }))) }
  return { draw, readings, unmount: () => act(async () => root.unmount()) }
}

test('a surface is out of the tree until it is first opened, and in it on that very render', async () => {
  await withDom(async (dom) => {
    const { draw, readings, unmount } = await harness(dom)
    await draw(false)
    assert.equal(readings.at(-1), false)
    const before = readings.length
    await draw(true)
    // No render saw it open and absent: the render that opens it already has it.
    assert.equal(readings.slice(before).includes(false), false)
    await unmount()
  })
})

test('it stays in the tree after it closes, and opens again without leaving it', async () => {
  await withDom(async (dom) => {
    const { draw, readings, unmount } = await harness(dom)
    await draw(true)
    await draw(false)
    assert.equal(readings.at(-1), true)
    const before = readings.length
    await draw(true)
    await draw(false)
    assert.equal(readings.slice(before).includes(false), false)
    await unmount()
  })
})

test('a surface that starts open is there from the first render', async () => {
  await withDom(async (dom) => {
    const { draw, readings, unmount } = await harness(dom)
    await draw(true)
    assert.equal(readings[0], true)
    await unmount()
  })
})
