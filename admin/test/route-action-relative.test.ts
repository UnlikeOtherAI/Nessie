import assert from 'node:assert/strict'
import test from 'node:test'
import { JSDOM } from 'jsdom'
import { act, createElement as h, useLayoutEffect, useMemo, useRef } from 'react'
import { createRoot } from 'react-dom/client'
import { MemoryRouter, Outlet, Route, Routes, useLocation, useNavigate } from 'react-router-dom'
import { createRouteOpener } from '../src/navigation/route-action'
import { PhoneNavigationContext, type PhoneNavigationApi } from '../src/navigation/PhoneNavigationContext'
import { useOpenRoute } from '../src/navigation/useOpenRoute'

test('a route action resolves relative to its caller rather than the shell provider route', async () => {
  const dom = new JSDOM('<!doctype html><div id="root"></div>', { url: 'https://app.example' })
  const previous = new Map<string, PropertyDescriptor | undefined>()
  for (const [key, value] of Object.entries({ window: dom.window, document: dom.window.document,
    HTMLElement: dom.window.HTMLElement, IS_REACT_ACT_ENVIRONMENT: true })) {
    previous.set(key, Object.getOwnPropertyDescriptor(globalThis, key))
    Object.defineProperty(globalThis, key, { configurable: true, writable: true, value })
  }
  let open: ReturnType<typeof useOpenRoute>
  let current: ReturnType<typeof useLocation>
  const Shell = () => {
    const location = useLocation()
    const navigate = useNavigate()
    const state = useRef({ location, navigate })
    useLayoutEffect(() => { state.current = { location, navigate } }, [location, navigate])
    const api = useMemo(() => ({ open: createRouteOpener(() => state.current) }) as PhoneNavigationApi, [])
    return h(PhoneNavigationContext.Provider, { value: api }, h(Outlet))
  }
  const Caller = () => { open = useOpenRoute(); current = useLocation(); return h('p', null, current.pathname) }
  const root = createRoot(dom.window.document.getElementById('root')!)
  try {
    await act(async () => root.render(h(MemoryRouter, { initialEntries: ['/projects/alpha'] },
      h(Routes, null, h(Route, { path: '/projects', element: h(Shell) },
        h(Route, { path: ':projectId', element: h(Caller) }),
        h(Route, { path: ':projectId/details', element: h(Caller) }))))))
    await act(async () => { await open!('details', { replace: true, state: { from: 'project' } }) })
    assert.equal(current!.pathname, '/projects/alpha/details')
    assert.deepEqual(current!.state, { from: 'project' })
  } finally {
    await act(async () => root.unmount()); dom.window.close()
    for (const [key, descriptor] of previous) {
      if (descriptor) Object.defineProperty(globalThis, key, descriptor)
      else Reflect.deleteProperty(globalThis, key)
    }
  }
})
