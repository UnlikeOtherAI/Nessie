import assert from 'node:assert/strict'
import test from 'node:test'
import { JSDOM } from 'jsdom'

// Rendered locally only. Import the query observer after installing the browser
// globals so its normal foreground interval behavior is actually exercised.
test('three retained layers pause polls, reveal once and preserve DOM while global reads continue', async (t) => {
  const dom = new JSDOM('<!doctype html><div id="root"></div>', { url: 'https://app.example', pretendToBeVisual: true })
  const previous = new Map<string, PropertyDescriptor | undefined>()
  const globals = { window: dom.window, document: dom.window.document, HTMLElement: dom.window.HTMLElement,
    navigator: dom.window.navigator, MutationObserver: dom.window.MutationObserver,
    requestAnimationFrame: dom.window.requestAnimationFrame.bind(dom.window),
    cancelAnimationFrame: dom.window.cancelAnimationFrame.bind(dom.window), IS_REACT_ACT_ENVIRONMENT: true }
  for (const [key, value] of Object.entries(globals)) {
    previous.set(key, Object.getOwnPropertyDescriptor(globalThis, key))
    Object.defineProperty(globalThis, key, { configurable: true, writable: true, value })
  }
  t.mock.timers.enable({ apis: ['setTimeout', 'setInterval'] })
  const React = await import('react')
  const { act, createElement: h } = React
  const oldReact = Object.getOwnPropertyDescriptor(globalThis, 'React')
  Object.defineProperty(globalThis, 'React', { configurable: true, writable: true, value: React })
  const { createRoot } = await import('react-dom/client')
  const { createPortal } = await import('react-dom')
  const { QueryClient, QueryClientProvider, useQuery } = await import('@tanstack/react-query')
  const { OverlayLayerProvider } = await import('../src/navigation/overlay-layer.js')
  const { useLayerRead, useLayerRefresh } = await import('../src/providers/LayerReadActivityProvider.js')
  const client = new QueryClient({ defaultOptions: { queries: { retry: false, staleTime: Infinity } } })
  const counts = new Map<string, number>()
  const layers = Array.from({ length: 3 }, (_, index) => {
    const element = dom.window.document.createElement('section')
    element.dataset.phoneNavigationRoute = `fixture:${index}`
    dom.window.document.body.appendChild(element)
    return element
  })
  let refresh: (() => Promise<unknown>) | undefined
  const Read = ({ id, global = false }: { id: string; global?: boolean }) => {
    const enabled = useLayerRead(['activity', id])
    useQuery({ queryKey: ['activity', id], enabled: global || enabled,
      refetchInterval: 20, queryFn: async () => {
        counts.set(id, (counts.get(id) ?? 0) + 1)
        return id
      } })
    const pull = useLayerRefresh()
    if (id === 'page-0') refresh = pull
    return h('div', null, h('input', { defaultValue: 'draft' }), h('div', { 'data-scroll': id }, id))
  }
  const UnadaptedRead = () => {
    useQuery({ queryKey: ['activity', 'unadapted-visible'], queryFn: async () => {
      counts.set('unadapted-visible', (counts.get('unadapted-visible') ?? 0) + 1)
      return 'visible detail'
    } })
    return null
  }
  const root = createRoot(dom.window.document.getElementById('root')!)
  const flush = async () => act(async () => { await Promise.resolve(); t.mock.timers.tick(0) })
  try {
    await act(async () => root.render(h(QueryClientProvider, { client },
      ...layers.map((layer, index) => createPortal(h(OverlayLayerProvider, { element: () => layer },
        h(Read, { id: `page-${index}` }), index === 0 ? h(UnadaptedRead) : null), layer)),
      h(Read, { id: 'global', global: true }))))
    await flush()
    const input = layers[0]!.querySelector('input')!
    input.value = 'unfinished draft'
    const scroller = layers[0]!.querySelector<HTMLElement>('[data-scroll]')!
    scroller.scrollTop = 117
    await act(async () => {
      for (const layer of layers) layer.setAttribute('inert', '')
      await Promise.resolve()
    })
    await flush()
    const covered = new Map(counts)
    await act(async () => { t.mock.timers.tick(60); await Promise.resolve() })
    await flush()
    for (let index = 0; index < 3; index += 1) {
      assert.equal(counts.get(`page-${index}`), covered.get(`page-${index}`), 'covered observers must not poll')
    }
    assert.ok((counts.get('global') ?? 0) > (covered.get('global') ?? 0), 'the shell observer stays active')
    await act(async () => { layers[0]!.removeAttribute('inert'); await Promise.resolve() })
    await flush()
    assert.equal(counts.get('page-0'), (covered.get('page-0') ?? 0) + 1, 'one exact reveal reconciliation')
    assert.equal(layers[0]!.querySelector('input'), input)
    assert.equal(input.value, 'unfinished draft')
    assert.equal(scroller.scrollTop, 117)
    const beforePull = new Map(counts)
    await act(async () => { await refresh!() })
    await flush()
    assert.equal(counts.get('page-0'), (beforePull.get('page-0') ?? 0) + 1)
    for (const id of ['page-1', 'page-2']) assert.equal(counts.get(id), beforePull.get(id))
    for (const id of ['global', 'unadapted-visible']) assert.equal(counts.get(id), (beforePull.get(id) ?? 0) + 1)
  } finally {
    await act(async () => root.unmount())
    client.clear()
    t.mock.timers.reset()
    dom.window.close()
    if (oldReact) Object.defineProperty(globalThis, 'React', oldReact)
    else Reflect.deleteProperty(globalThis, 'React')
    for (const [key, descriptor] of previous) {
      if (descriptor) Object.defineProperty(globalThis, key, descriptor)
      else Reflect.deleteProperty(globalThis, key)
    }
  }
})
