import assert from 'node:assert/strict'
import test from 'node:test'
import { isStackTransitioning } from '../src/navigation/transition-state'
import { NATIVE_STACK_COMMIT_TIMEOUT_MS, __resetNativeStack } from '../src/navigation/native-stack'
import {
  mountPhoneNavigationViewport as mount,
  type PhoneNavigationViewportHarness as Harness,
} from './support/phone-navigation-viewport-harness'

// On an installed shell's own navigation stack the shell runs the motion. The
// page holds its outgoing layer on screen, says which layer follows, and swaps
// when the shell commits: nothing here slides.
type Posted = { type: string; id?: number; [key: string]: unknown }
type ShellWindow = Window & {
  ReactNativeWebView?: { postMessage: (data: string) => void }
  __nessieNativeShell?: Record<string, unknown>
  __nessieStackCommit?: (id: number) => void
}

const adoptStack = async (harness: Harness, formFactor = 'phone'): Promise<Posted[]> => {
  const posted: Posted[] = []
  __resetNativeStack()
  await harness.render(() => {
    const shell = window as ShellWindow
    shell.ReactNativeWebView = { postMessage: (data) => posted.push(JSON.parse(data) as Posted) }
    shell.__nessieNativeShell = {
      nativeStack: 1, chatPreview: 2, chatApiOrigin: window.location.origin, formFactor, platform: 'ios',
    }
    window.dispatchEvent(new window.Event('nessie:native-shell-info'))
  })
  return posted
}

const release = (): void => {
  const shell = window as ShellWindow
  delete shell.ReactNativeWebView
  delete shell.__nessieNativeShell
  delete shell.__nessieStackCommit
  __resetNativeStack()
}

const changes = (posted: Posted[]): Posted[] => posted.filter(message => message.type === 'nessie:stack-change')

test('a push holds the outgoing screen until the shell commits, then swaps without sliding', async () => {
  const harness = await mount('/channels')
  try {
    const posted = await adoptStack(harness)
    await harness.goTo('/channels/channel_a', false)
    const [change] = changes(posted)
    assert.ok(change, 'the page names the layer that follows')
    assert.equal(change.direction, 'forward')
    assert.notEqual(change.from, change.to)
    const outgoing = harness.layer('outgoing')
    const incoming = harness.layer('incoming')
    assert.equal(outgoing?.dataset.phoneNavigationPathname, '/channels')
    assert.match(outgoing?.className ?? '', /phone-navigation-screen--forward-source-ready/, 'the list stays in place')
    assert.match(incoming?.className ?? '', /phone-navigation-screen--forward-ready/, 'the conversation waits off screen')
    assert.equal(isStackTransitioning(), true, 'redirects wait for the hand-over')
    await harness.paintFrame()
    await harness.paintFrame()
    assert.ok(harness.layer('incoming'), 'frames alone start no motion')

    await harness.render(() => (window as ShellWindow).__nessieStackCommit?.(change.id ?? 0))
    assert.equal(harness.layer('current')?.dataset.phoneNavigationPathname, '/channels/channel_a')
    assert.equal(harness.layer('incoming'), null)
    assert.equal(isStackTransitioning(), false)
    await harness.paintFrame()
    await harness.paintFrame()
    assert.ok(
      posted.some(message => message.type === 'nessie:stack-painted' && message.id === change.id),
      'the shell hears when the screen is drawn',
    )
  } finally {
    // The shell's globals live on the harness's window, which unmount takes away.
    release()
    await harness.unmount()
  }
})

test('Back holds the screen being left, and the swap reveals the one beneath', async () => {
  const harness = await mount('/channels')
  try {
    const posted = await adoptStack(harness)
    await harness.goTo('/channels/channel_a', false)
    const [push] = changes(posted)
    await harness.render(() => (window as ShellWindow).__nessieStackCommit?.(push?.id ?? 0))
    await harness.pressBack()
    const back = changes(posted)[1]
    assert.ok(back, 'Back is announced like a push')
    assert.equal(back.direction, 'back')
    assert.equal(back.from, push?.to)
    assert.equal(back.to, push?.from)
    assert.equal(harness.layer('outgoing')?.dataset.phoneNavigationPathname, '/channels/channel_a',
      'the conversation stays on screen while the shell takes its picture')
    await harness.render(() => (window as ShellWindow).__nessieStackCommit?.(back.id ?? 0))
    assert.equal(harness.layer('current')?.dataset.phoneNavigationPathname, '/channels')
    assert.equal(isStackTransitioning(), false)
  } finally {
    // The shell's globals live on the harness's window, which unmount takes away.
    release()
    await harness.unmount()
  }
})

test('a shell that never commits does not strand the page on the old screen', async () => {
  const harness = await mount('/channels')
  try {
    const posted = await adoptStack(harness)
    await harness.goTo('/channels/channel_a', false)
    assert.equal(changes(posted).length, 1)
    await harness.flush(NATIVE_STACK_COMMIT_TIMEOUT_MS + 80)
    assert.equal(harness.layer('current')?.dataset.phoneNavigationPathname, '/channels/channel_a')
    assert.equal(isStackTransitioning(), false)
  } finally {
    // The shell's globals live on the harness's window, which unmount takes away.
    release()
    await harness.unmount()
  }
})

test('the page reports the layer it stands on and leaves the edge swipe to the shell', async () => {
  const harness = await mount('/channels')
  try {
    const posted = await adoptStack(harness)
    await harness.goTo('/channels/channel_a', false)
    const [push] = changes(posted)
    await harness.render(() => (window as ShellWindow).__nessieStackCommit?.(push?.id ?? 0))
    await harness.flush()
    const state = posted.filter(message => message.type === 'nessie:stack-state').at(-1)
    assert.equal(state?.layerKey, push?.to)
    assert.equal(state?.swipeBack, true, 'a plain return may be swiped')

    harness.touch('touchstart', 6, 300)
    harness.touch('touchmove', 120, 301)
    harness.touch('touchmove', 300, 302)
    harness.touch('touchend', 330, 303, undefined, 16)
    await harness.flush(450)
    assert.equal(harness.locationLabel(), '/channels/channel_a', 'the page runs no swipe of its own')
    assert.equal(harness.layer('current')?.style.transform ?? '', '')
  } finally {
    // The shell's globals live on the harness's window, which unmount takes away.
    release()
    await harness.unmount()
  }
})

test('a frozen stack keeps its screen while a native conversation covers it', async () => {
  const { act, createElement } = await import('react')
  const { createRoot } = await import('react-dom/client')
  const { MemoryRouter } = await import('react-router-dom')
  const { QueryClient, QueryClientProvider } = await import('@tanstack/react-query')
  const { PhoneNavigationViewport } = await import('../src/layouts/admin-shell/PhoneNavigationViewport')
  const { isLayerCovered } = await import('../src/navigation/overlay-layer')
  const harness = await mount('/channels')
  const container = document.createElement('div')
  document.body.append(container)
  const root = createRoot(container)
  const client = new QueryClient()
  const draw = (pathname: string, frozen: boolean, label: string) => act(async () => {
    root.render(createElement(QueryClientProvider, { client }, createElement(MemoryRouter, null, createElement(
      PhoneNavigationViewport, { frozen, pathname }, createElement('p', { 'data-label': label }, label),
    ))))
  })
  try {
    await draw('/projects', false, 'projects')
    assert.equal(container.querySelector('[data-label]')?.textContent, 'projects')
    const layer = container.querySelector<HTMLElement>('[data-phone-navigation-layer="current"]')
    assert.ok(layer)
    assert.equal(isLayerCovered(layer), false)
    await draw('/channels/channel_a', true, 'conversation')
    assert.equal(isLayerCovered(layer), true, 'a move reply must wait while the native page covers the web layer')
    assert.equal(container.querySelector('[data-label]')?.textContent, 'projects',
      'the route a native screen stands on is never drawn beneath it')
    assert.equal(
      container.querySelector('[data-phone-navigation-layer="current"]')?.getAttribute('data-phone-navigation-pathname'),
      '/projects')
    await draw('/projects', false, 'projects again')
    assert.equal(isLayerCovered(layer), false)
    assert.equal(container.querySelector('[data-label]')?.textContent, 'projects again')
    assert.equal(container.querySelectorAll('[data-phone-navigation-layer]').length, 1, 'returning moves nothing')
  } finally {
    await act(async () => root.unmount())
    client.clear()
    container.remove()
    release()
    await harness.unmount()
  }
})

test('unfreezing onto a different web route emits no stale stack-change against the buried web layer', async () => {
  const { act, createElement } = await import('react')
  const { createRoot } = await import('react-dom/client')
  const { MemoryRouter } = await import('react-router-dom')
  const { QueryClient, QueryClientProvider } = await import('@tanstack/react-query')
  const { PhoneNavigationViewport } = await import('../src/layouts/admin-shell/PhoneNavigationViewport')
  const harness = await mount('/projects')
  const posted = await adoptStack(harness)
  const container = document.createElement('div')
  document.body.append(container)
  const root = createRoot(container)
  const client = new QueryClient()
  const draw = (pathname: string, frozen: boolean, label: string) => act(async () => {
    root.render(createElement(QueryClientProvider, { client }, createElement(MemoryRouter, null, createElement(
      PhoneNavigationViewport, { frozen, pathname }, createElement('p', { 'data-label': label }, label),
    ))))
  })
  try {
    await draw('/projects/p1', false, 'project-1')
    await draw('/projects/p1/boards/b1/settings', false, 'board-settings')
    const push = changes(posted).at(-1)
    assert.equal(push?.direction, 'forward')
    await act(async () => { (window as ShellWindow).__nessieStackCommit?.(push?.id ?? 0) })
    const beforeFreeze = changes(posted).length

    // Native screen covers the buried depth-2 web screen, then navigates to a shallower web route.
    await draw('/channels/c1', true, 'native-chat')
    await draw('/projects/p1', false, 'project-1-again')
    assert.equal(changes(posted).length, beforeFreeze,
      'unfreezing onto a shallower route must not emit a bogus Back transition')
    assert.equal(
      container.querySelector('[data-phone-navigation-layer="current"]')?.getAttribute('data-phone-navigation-pathname'),
      '/projects/p1')
  } finally {
    await act(async () => root.unmount())
    client.clear()
    container.remove()
    release()
    await harness.unmount()
  }
})

// An iPad draws the section's list in a column of its own. The page keeps its
// two columns, and its detail column is the stack the shell presents.
const drawSplit = async (formFactor: string) => {
  const { act, createElement } = await import('react')
  const { createRoot } = await import('react-dom/client')
  const { MemoryRouter } = await import('react-router-dom')
  const { QueryClient, QueryClientProvider } = await import('@tanstack/react-query')
  const { PhoneNavigationViewport } = await import('../src/layouts/admin-shell/PhoneNavigationViewport')
  const harness = await mount('/channels')
  const posted = await adoptStack(harness, formFactor)
  const container = document.createElement('div')
  document.body.append(container)
  const root = createRoot(container)
  const client = new QueryClient()
  const draw = (pathname: string) => act(async () => {
    root.render(createElement(QueryClientProvider, { client }, createElement(MemoryRouter, null, createElement(
      PhoneNavigationViewport, { layout: 'split', pathname }, createElement('p', { 'data-label': pathname }, pathname),
    ))))
  })
  const layer = (role: string) => container.querySelector<HTMLElement>(`[data-phone-navigation-layer="${role}"]`)
  const close = async () => {
    await act(async () => root.unmount())
    client.clear()
    container.remove()
    release()
    await harness.unmount()
  }
  return { act, close, draw, layer, posted }
}

test('an iPad\'s detail column hands a deeper screen to the shell and names the layer it stands on', async () => {
  const split = await drawSplit('ipad')
  try {
    await split.draw('/admin/agents')
    assert.equal(changes(split.posted).length, 0)
    const first = split.posted.filter(message => message.type === 'nessie:stack-state').at(-1)
    assert.ok(first?.layerKey, 'the floor of the detail column is named')
    assert.equal(first.swipeBack, false, 'the floor has nothing to swipe back to')

    await split.draw('/admin/agents/a1')
    const [change] = changes(split.posted)
    assert.ok(change, 'the page names the layer that follows')
    assert.equal(change.direction, 'forward')
    assert.equal(change.from, first.layerKey)
    assert.equal(split.layer('outgoing')?.dataset.phoneNavigationPathname, '/admin/agents',
      'the list of agents stays on screen until the shell has its picture')

    await split.act(async () => { (window as ShellWindow).__nessieStackCommit?.(change.id ?? 0) })
    assert.equal(split.layer('current')?.dataset.phoneNavigationPathname, '/admin/agents/a1')
    assert.equal(split.layer('incoming'), null)
  } finally {
    await split.close()
  }
})

test('a row beside the list replaces the detail in place: nothing is handed over', async () => {
  const split = await drawSplit('ipad')
  try {
    await split.draw('/channels/c1')
    await split.draw('/channels/c2')
    assert.equal(changes(split.posted).length, 0, 'the shell keeps one floor and the page swaps what it shows')
    assert.equal(split.layer('current')?.dataset.phoneNavigationPathname, '/channels/c2')
  } finally {
    await split.close()
  }
})
