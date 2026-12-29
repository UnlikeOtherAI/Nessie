import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import test from 'node:test'
import { JSDOM } from 'jsdom'
import { familyAddressOf } from '../src/navigation/family-addresses.js'
import { matchSurface } from '../src/navigation/surfaces.js'

const settle = async (act: (callback: () => Promise<void>) => Promise<void>): Promise<void> => {
  await act(async () => {
    await new Promise((resolve) => setTimeout(resolve, 0))
    await new Promise((resolve) => setTimeout(resolve, 0))
  })
}

test('router.tsx redirects through RedirectRoute, never a bare Navigate', () => {
  const source = readFileSync(new URL('../src/router.tsx', import.meta.url), 'utf8')
  assert.doesNotMatch(source, /<Navigate\b/)
  assert.doesNotMatch(source, /\bNavigate\b[^a-zA-Z]/)
  assert.match(source, /<RedirectRoute to=/)
  const bookmark = source.indexOf("path: '/knowledge-base/pages/:pageId'")
  assert.ok(bookmark >= 0 && bookmark < source.search(/element: <AdminShellLayout\b/),
    'document bookmark resolves before the shell tries to classify a stack screen')
  const settings = source.indexOf("path: '/admin/organization', element: <OrganizationPageRedirect")
  assert.ok(settings >= 0 && settings < source.search(/element: <AdminShellLayout\b/))
  assert.equal(matchSurface('/admin/organization')?.surface.type, 'redirect')
  assert.equal(matchSurface('/admin/organisation')?.surface.type, 'detail')
})

test('router.tsx redirects /channels/threads to /channels/inbox/threads before :channelId', () => {
  const source = readFileSync(new URL('../src/router.tsx', import.meta.url), 'utf8')
  const threadsIndex = source.indexOf("path: '/channels/threads'")
  const channelsIndex = source.indexOf("path: '/channels'")
  assert.ok(threadsIndex >= 0, '/channels/threads route is declared')
  assert.ok(channelsIndex > threadsIndex, '/channels/threads precedes /channels/:channelId')
  assert.match(source, /pathname: '\/channels\/inbox\/threads'/)

  const matched = matchSurface('/channels/threads')
  assert.ok(matched)
  assert.equal(matched.surface.section, 'channels')
  assert.equal(matched.surface.identityOf, undefined)
  assert.equal(familyAddressOf({ pathname: '/channels/threads' }), null)
})

for (const [pathname, search, destination] of [
  ['/work', '', '/projects'],
  ['/knowledge-base/pages/page-1', '?spaceId=stale-home&view=tree', '/knowledge-base?view=tree&pageId=page-1'],
  ['/admin/organization', '', '/admin/organisation'],
  ['/admin/organization', '?tab=appearance', '/admin/organisation?tab=appearance'],
] as const) {
test(`a direct link to ${pathname}${search} is replaced with ${destination} and keeps its state`, async () => {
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

  const React = await import('react')
  const { act, createElement: h } = React
  const { createRoot } = await import('react-dom/client')
  const { createMemoryRouter, RouterProvider, useLocation } = await import('react-router-dom')
  const { RedirectRoute } = await import('../src/navigation/RedirectRoute.js')
  const { KnowledgePageRedirect } = await import('../src/navigation/KnowledgePageRedirect.js')
  const { OrganizationPageRedirect } = await import('../src/navigation/OrganizationPageRedirect.js')
  ;(globalThis as typeof globalThis & { React: typeof React }).React = React

  const Probe = () => {
    const location = useLocation()
    return h('p', null, JSON.stringify(location.state))
  }
  const router = createMemoryRouter([
    { path: '/before', element: h('p', null, 'Before') },
    { path: '/work', element: h(RedirectRoute, { to: '/projects' }) },
    { path: '/knowledge-base/pages/:pageId', element: h(KnowledgePageRedirect) },
    { path: '/knowledge-base', element: h(Probe) },
    { path: '/admin/organization', element: h(OrganizationPageRedirect) },
    { path: '/admin/organisation', element: h(Probe) },
    { path: '/projects', element: h(Probe) },
  ], {
    initialEntries: ['/before', {
      pathname, search, hash: '#section',
      state: { returnTo: '/channels/c1' },
    }],
    initialIndex: 1,
  })
  const container = dom.window.document.createElement('div')
  dom.window.document.body.appendChild(container)
  const root = createRoot(container)

  try {
    await act(async () => root.render(h(RouterProvider, { router })))
    await settle(act)

    assert.equal(router.state.location.pathname + router.state.location.search, destination)
    if (pathname === '/admin/organization') assert.equal(router.state.location.hash, '#section')
    assert.deepEqual(router.state.location.state, { returnTo: '/channels/c1' })
    assert.equal(container.textContent, JSON.stringify({ returnTo: '/channels/c1' }))
    // Replaced, not pushed: Back from the destination returns to /before.
    await act(async () => { await router.navigate(-1) })
    await settle(act)
    assert.equal(router.state.location.pathname, '/before')
  } finally {
    await act(async () => root.unmount())
    for (const [key, descriptor] of previous) {
      if (descriptor) Object.defineProperty(globalThis, key, descriptor)
      else delete (globalThis as Record<string, unknown>)[key]
    }
  }
})
}
