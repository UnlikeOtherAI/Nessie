import assert from 'node:assert/strict'
import test from 'node:test'
import { JSDOM } from 'jsdom'

const LEAF_WARNING_RE = /Matched leaf route at location .* does not have an element or Component/

const withDom = async (run: (dom: JSDOM) => Promise<void>): Promise<void> => {
  const dom = new JSDOM('<!doctype html><html><body></body></html>', {
    pretendToBeVisual: true,
    url: 'https://app.example/',
  })
  const values = {
    document: dom.window.document,
    Element: dom.window.Element,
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
  }
}

test('element: null silences React Router missing-element warning on parent-rendered leaf routes', async () => {
  await withDom(async (dom) => {
    const React = await import('react')
    const { act, createElement: h } = React
    const { createRoot } = await import('react-dom/client')
    const { createMemoryRouter, Outlet, RouterProvider } = await import('react-router-dom')
    ;(globalThis as typeof globalThis & { React: typeof React }).React = React

    const warnings: string[] = []
    const originalWarn = console.warn
    console.warn = (...args: unknown[]) => {
      warnings.push(args.map(String).join(' '))
    }

    const Parent = () => h('div', null, 'channels', h(Outlet))
    const container = dom.window.document.createElement('div')
    dom.window.document.body.appendChild(container)
    const root = createRoot(container)

    try {
      // Control: omitting `element` on a leaf route triggers React Router's warning.
      const warnRouter = createMemoryRouter([
        {
          path: '/channels',
          element: h(Parent),
          children: [{ path: ':channelId' }],
        },
      ], { initialEntries: ['/channels/3b94487f-22ff-43fe-886b-d6ea7b872d1e'] })

      await act(async () => root.render(h(RouterProvider, { router: warnRouter })))
      assert.ok(
        warnings.some((msg) => LEAF_WARNING_RE.test(msg)),
        `expected React Router leaf-route warning when element is omitted, got: ${JSON.stringify(warnings)}`,
      )

      // Fix: explicit `element: null` silences the warning across all Channels/Family leaf paths.
      warnings.length = 0
      const cleanRouter = createMemoryRouter([
        {
          path: '/channels',
          element: h(Parent),
          children: [
            { index: true, element: null },
            { path: 'new', element: h('div', null, 'compose') },
            { path: ':channelId/threads/:threadId/replies/:rootMessageId', element: null },
            { path: ':channelId/threads/:threadId/dashboards/:dashboardId', element: null },
            { path: ':channelId/threads/:threadId', element: null },
            { path: ':channelId/tools/:toolId', element: null },
            { path: ':channelId/threads/:threadId/info', element: null },
            { path: ':channelId/threads/:threadId/info/members', element: null },
            { path: ':channelId/threads/:threadId/info/members/add', element: null },
            { path: ':channelId/search', element: null },
            { path: ':channelId/info', element: null },
            { path: ':channelId/info/members', element: null },
            { path: ':channelId/info/members/add', element: null },
            { path: ':channelId', element: null },
          ],
        },
        {
          path: '/family/chat',
          element: h(Parent),
          children: [
            { index: true, element: null },
            { path: ':channelId', element: null },
          ],
        },
      ], { initialEntries: ['/channels'] })

      await act(async () => root.render(h(RouterProvider, { router: cleanRouter })))
      for (const path of [
        '/channels/3b94487f-22ff-43fe-886b-d6ea7b872d1e',
        '/channels/3b94487f-22ff-43fe-886b-d6ea7b872d1e?tab=files',
        '/channels/c1/threads/t1',
        '/channels/c1/threads/t1/replies/m1',
        '/channels/c1/info',
        '/family/chat',
        '/family/chat/c1',
      ]) {
        await act(async () => { await cleanRouter.navigate(path) })
      }

      assert.deepEqual(
        warnings.filter((msg) => LEAF_WARNING_RE.test(msg)),
        [],
        `expected no leaf-route warnings with element: null, got: ${JSON.stringify(warnings)}`,
      )
    } finally {
      console.warn = originalWarn
      await act(async () => root.unmount())
    }
  })
})
