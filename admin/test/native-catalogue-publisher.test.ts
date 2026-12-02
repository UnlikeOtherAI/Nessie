import assert from 'node:assert/strict'
import test from 'node:test'
import { mountPhoneNavigationViewport as mount } from './support/phone-navigation-viewport-harness'
import { stubResizeObserver } from './support/resize-observer-stub'

// A native list press can change the route, which retires the publisher that took the press.
// On a list that stays published across that change (the iPad's own list column) a retired
// publisher that published once more bound the native list to an owner that heard nothing.
type Posted = {
  type: string; owner: string; revision: number; retire?: boolean; departing?: boolean; routeKey?: string
}
type ShellWindow = Window & {
  ReactNativeWebView?: { postMessage: (data: string) => void }
  __nessieNativeChatEpoch?: number
}

test('a publisher that its own press retired never publishes again', async () => {
  const harness = await mount('/channels')
  const { act, createElement, useRef, useState } = await import('react')
  const { createRoot } = await import('react-dom/client')
  const { useNativeCatalogue } = await import('../src/components/shared/interface/useNativeCatalogue')
  const { activateTeamContent, retireTeamContent } = await import('../src/lib/team-content-context')
  type Read = Parameters<typeof useNativeCatalogue>[5]['current']

  const scope = globalThis as Record<string, unknown>
  const previous = { mutation: scope.MutationObserver, resize: scope.ResizeObserver }
  stubResizeObserver(window as Window & typeof globalThis)
  scope.MutationObserver = window.MutationObserver
  scope.ResizeObserver = window.ResizeObserver
  const shell = window as ShellWindow
  const posted: Posted[] = []
  shell.ReactNativeWebView = { postMessage: (data) => posted.push(JSON.parse(data) as Posted) }
  shell.__nessieNativeChatEpoch = 1
  activateTeamContent({ apiOrigin: window.location.origin, userId: 'u', organizationId: 'o', teamId: 't' })

  const List = () => {
    const [routeKey, setRouteKey] = useState('route-1')
    const root = useRef<HTMLElement | null>(null)
    const nav = useRef<HTMLElement | null>(null)
    const read = useRef<Read>(() => null)
    read.current = () => ({
      model: { id: 'channels', label: 'Channels', entries: [] },
      // The row opens another page: a new history entry, so a new publisher.
      activate: () => setRouteKey('route-2'),
    })
    useNativeCatalogue(root, nav, 'menu', true, routeKey, read)
    return createElement('div', { 'data-nessie-native-list-column': '' }, createElement('div', {
      ref: (element: HTMLElement | null) => {
        root.current = element
        // jsdom lays nothing out; the column the shell draws itself is beside the window.
        if (element) element.getBoundingClientRect = () => ({ left: -400, top: 0, width: 320, height: 800 }) as DOMRect
      },
    }, createElement('nav', { ref: nav })))
  }

  const container = document.createElement('div')
  document.body.append(container)
  const view = createRoot(container)
  const tell = (name: string, message: Posted, id?: string) => act(async () => {
    window.dispatchEvent(new window.CustomEvent(name, { detail: {
      owner: message.owner, epoch: 1, revision: message.revision, id } }))
  })
  try {
    await act(async () => view.render(createElement(List)))
    const first = posted.find(message => message.type === 'nessie:menu-column' && !message.retire)
    assert.ok(first, 'the list publishes its rows')
    assert.equal(first.routeKey, 'route-1')

    await tell('nessie:menu-presented', first, 'presented')
    await tell('nessie:menu-command', first, 'row')
    await harness.paintFrame()
    await harness.paintFrame()

    const menus = posted.filter(message => message.type === 'nessie:menu-column')
    const retiredAt = menus.findIndex(message => message.owner === first.owner && message.retire && message.departing)
    assert.notEqual(retiredAt, -1, 'the press changed the route, which retired the first publisher')
    assert.deepEqual(menus.slice(retiredAt + 1).filter(message => message.owner === first.owner), [],
      'a retired publisher says nothing more')
    const live = menus.filter(message => !message.retire).at(-1)
    assert.equal(live?.routeKey, 'route-2', 'the rows on screen belong to the publisher of the new page')
    assert.notEqual(live?.owner, first.owner)
  } finally {
    await act(async () => view.unmount())
    container.remove()
    retireTeamContent()
    delete shell.ReactNativeWebView
    delete shell.__nessieNativeChatEpoch
    scope.MutationObserver = previous.mutation
    scope.ResizeObserver = previous.resize
    await harness.unmount()
  }
})
