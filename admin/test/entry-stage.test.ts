import assert from 'node:assert/strict'
import test from 'node:test'

import { JSDOM, VirtualConsole } from 'jsdom'
import { initializeTestLocalization } from './support/localization-assertions.js'

/**
 * The entry stage is the one owner of the waiting card. These render it in a
 * document and drive its clock by hand: the window's timers are replaced, so
 * the grace, the fade and the long-wait threshold are exact rather than slept.
 */

type Timer = { at: number; callback: () => void; id: number }

const stageDocument = async (url = 'https://acme.nessie.example/design/channels') => {
  await initializeTestLocalization()
  const errors: string[] = []
  const console = new VirtualConsole()
  console.on('jsdomError', (error) => errors.push(error.message))
  const dom = new JSDOM('<!doctype html><html><body><div id="root"></div></body></html>',
    { pretendToBeVisual: true, url, virtualConsole: console })
  let now = 0
  let nextId = 1
  let timers: Timer[] = []
  dom.window.setTimeout = ((callback: () => void, delay = 0) => {
    const id = nextId++
    timers.push({ at: now + delay, callback, id })
    return id
  }) as unknown as typeof dom.window.setTimeout
  dom.window.clearTimeout = ((id: number) => {
    timers = timers.filter((timer) => timer.id !== id)
  }) as unknown as typeof dom.window.clearTimeout
  const values = {
    document: dom.window.document, Element: dom.window.Element, HTMLElement: dom.window.HTMLElement,
    IS_REACT_ACT_ENVIRONMENT: true, navigator: dom.window.navigator, window: dom.window,
  }
  const previous = new Map<string, PropertyDescriptor | undefined>()
  for (const [key, value] of Object.entries(values)) {
    previous.set(key, Object.getOwnPropertyDescriptor(globalThis, key))
    Object.defineProperty(globalThis, key, { configurable: true, value, writable: true })
  }
  const React = await import('react')
  ;(globalThis as typeof globalThis & { React: typeof React }).React = React
  const { createRoot } = await import('react-dom/client')
  const stage = await import('../src/providers/EntryStageProvider.js')
  const surface = await import('../src/components/overlays/EntryStageSurface.js')
  const root = createRoot(dom.window.document.getElementById('root')!)
  const { act } = React
  return {
    act, dom, errors, h: React.createElement, root, stage, surface,
    /** Run every timer due within the next `ms`, in order, as React would see them. */
    advance: async (ms: number) => {
      const until = now + ms
      for (;;) {
        const due = timers.filter((timer) => timer.at <= until).sort((left, right) => left.at - right.at)[0]
        if (!due) break
        timers = timers.filter((timer) => timer !== due)
        now = due.at
        await act(async () => due.callback())
      }
      now = until
    },
    card: () => dom.window.document.querySelector<HTMLElement>('.entry-stage'),
    /** Render beneath the stage, as the app does. */
    render: (children: unknown) => act(async () => {
      root.render(React.createElement(stage.EntryStageProvider, null, children as never))
    }),
    close: async () => {
      await act(async () => root.unmount())
      for (const [key, descriptor] of previous) {
        if (descriptor) Object.defineProperty(globalThis, key, descriptor)
        else Reflect.deleteProperty(globalThis, key)
      }
      dom.window.close()
    },
  }
}

const DESIGN = { name: 'Design', imageUrl: 'https://images.example/design.png' }
const SALES = { name: 'Sales', imageUrl: null }

test('gates that hand over to one another share one card, which fades off the app once the last lets go', async () => {
  const page = await stageDocument()
  const { h, render, stage, surface } = page
  const { EntryHold } = stage
  const { ENTRY_STAGE_FADE_MS, ENTRY_STAGE_GRACE_MS } = surface
  try {
    // The host lookup: nothing is known about the visitor.
    await render(h(EntryHold, { wordless: true }))
    const first = page.card()
    assert.ok(first, 'the first hold raises the stage in the commit that mounts it')
    assert.equal(first.getAttribute('data-leaving'), null)
    assert.equal(first.querySelector('h1'), null, 'a wait that does not know the team invents none')
    assert.ok(first.querySelector('.team-opening__mark'), 'the picture keeps its place while it is not known')
    assert.ok(first.querySelector('.team-opening__message.team-opening__pending'), 'and so do the words')
    assert.doesNotMatch(first.textContent ?? '', /Opening your team/, 'a visitor nobody knows is not opening a team')
    assert.equal(first.querySelector('main'), null, 'the stage covers a page that has its own main landmark')

    // It hands over to the session's wait, which knows the team and says so.
    await render(h('div', null, h(EntryHold, { identity: DESIGN })))
    assert.equal(page.card(), first, 'one element from the first hold onwards: nothing remounts')
    assert.equal(first.querySelector('h1')?.textContent, 'Design')
    assert.equal(first.querySelector('img')?.getAttribute('src'), DESIGN.imageUrl)
    assert.equal(first.querySelector('.team-opening__mark'), null)
    assert.equal(first.querySelector('p.team-opening__message')?.textContent, 'Opening your team…')

    // A gate lets go one commit before the next one holds: the stage does not blink.
    await render(h('p', null, 'Appearance resolved'))
    assert.equal(page.card(), first)
    assert.equal(first.getAttribute('data-leaving'), null)
    await page.advance(ENTRY_STAGE_GRACE_MS - 1)
    // The address's own gate waits next, and knows a different team.
    await render(h(EntryHold, { identity: SALES, wordless: true }))
    await page.advance(ENTRY_STAGE_GRACE_MS + ENTRY_STAGE_FADE_MS)
    assert.equal(page.card(), first, 'a hold inside the grace keeps the same card up')
    assert.equal(first.querySelector('h1')?.textContent, 'Design', 'the first name is not replaced')
    assert.equal(first.querySelector('p.team-opening__message')?.textContent, 'Opening your team…',
      'and words that were said are not taken back')

    // The app is ready.
    await render(h('p', null, 'Channels'))
    await page.advance(ENTRY_STAGE_GRACE_MS)
    assert.equal(first.getAttribute('data-leaving'), 'true', 'the card fades rather than cuts')
    await page.advance(ENTRY_STAGE_FADE_MS)
    assert.equal(page.card(), null)

    // The next wait in this document starts with nothing said.
    await render(h(EntryHold, { wordless: true }))
    assert.equal(page.card()?.querySelector('h1'), null)
    assert.ok(page.card()?.querySelector('.team-opening__message.team-opening__pending'))
  } finally { await page.close() }
})

test('a hold raised during the fade brings the same card straight back, for a wait of its own', async () => {
  const page = await stageDocument()
  const { h, render, stage, surface } = page
  try {
    await render(h(stage.EntryHold, { identity: DESIGN }))
    const card = page.card()
    await render(null)
    await page.advance(surface.ENTRY_STAGE_GRACE_MS)
    assert.equal(card?.getAttribute('data-leaving'), 'true')
    assert.equal(card?.querySelector('h1')?.textContent, 'Design', 'the card fades saying what it said')
    // Somebody picks another team before the card has gone.
    await render(h(stage.EntryHold, { identity: SALES }))
    assert.equal(page.card(), card)
    assert.equal(card?.getAttribute('data-leaving'), null)
    assert.equal(card?.querySelector('h1')?.textContent, 'Sales', 'the wait that is over does not name the next')
  } finally { await page.close() }
})

test('a wait that ends gives the screen back before anything that closes with it returns focus', async () => {
  const page = await stageDocument()
  const { dom, h, render, stage } = page
  const { useEffect } = await import('react')
  const covered = () => dom.window.document.getElementById('switch')!.closest('[inert]') !== null
  const seen: boolean[] = []
  // An overlay returns focus in its effect cleanup (hooks/useModalA11y.ts),
  // and a browser refuses to focus anything that is still inert.
  const Closing = () => {
    useEffect(() => () => { seen.push(covered()) }, [])
    return null
  }
  const app = (waiting: boolean) => [h('button', { id: 'switch', key: 'app', type: 'button' }, 'Switch team'),
    waiting ? h(stage.EntryHold, { key: 'hold' }) : null, waiting ? h(Closing, { key: 'closing' }) : null]
  try {
    await render(app(true))
    assert.equal(covered(), true)
    await render(app(false))
    assert.deepEqual(seen, [false])
  } finally { await page.close() }
})

test('the words reach a screen reader from a live region outside anything hidden', async () => {
  const page = await stageDocument()
  const { h, render, stage } = page
  try {
    await render(h(stage.EntryHold, { identity: DESIGN }))
    const region = page.card()?.querySelector('[role="status"]')
    assert.ok(region)
    assert.equal(region.getAttribute('aria-live'), 'polite')
    assert.equal(region.textContent, 'Opening your team…')
    assert.equal(region.closest('[aria-hidden="true"], [aria-busy="true"], [inert]'), null)
    assert.equal(page.card()?.querySelectorAll('[role="status"]').length, 1)
    // A wait with no words announces none.
    await render(null)
    await page.advance(1_000)
    await render(h(stage.EntryHold, { wordless: true }))
    assert.equal(page.card()?.querySelector('[role="status"]')?.textContent, '')
  } finally { await page.close() }
})

test('a way out appears only once the wait has run long, and only while it is still a wait', async () => {
  const page = await stageDocument()
  const { h, render, stage, surface } = page
  const { EntryHold } = stage
  const { ENTRY_STAGE_SLOW_MS } = surface
  const signIn = h('button', { type: 'button' }, 'Sign in')
  try {
    await render(h(EntryHold, { actions: signIn }))
    assert.equal(page.card()?.querySelector('button'), null, 'an ordinary wait shows no button')
    await page.advance(ENTRY_STAGE_SLOW_MS - 1)
    assert.equal(page.card()?.querySelector('button'), null)
    await page.advance(1)
    assert.equal(page.card()?.querySelector('button')?.textContent, 'Sign in')
    assert.equal(page.card()?.querySelector('.team-opening__progress, .team-opening__pending'), null)
    assert.equal(page.card()?.querySelector('[role="status"]')?.textContent, '')
    assert.doesNotMatch(page.card()?.textContent ?? '', /Opening your team/)
    // A wait with no way out of its own is still not a dead end: it offers a reload.
    await render(h(EntryHold))
    assert.equal(page.card()?.querySelector('button')?.textContent, 'Try again')
    await render(null)
    await page.advance(1_000)
    // A fresh wait starts its own clock.
    await render(h(EntryHold, { actions: signIn }))
    assert.equal(page.card()?.querySelector('button'), null)
  } finally { await page.close() }
})

test('a team check owns its deadline and yields directly to the sign-in screen', async () => {
  const page = await stageDocument()
  const { h, render, stage, surface } = page
  try {
    for (const elapsed of [100, surface.ENTRY_STAGE_SLOW_MS + 1]) {
      await render(h(stage.EntryHold, { identity: DESIGN, hasDeadline: true }))
      await page.advance(elapsed)
      assert.ok(page.card()?.querySelector('.team-opening__progress'))
      assert.equal(page.card()?.querySelector('button'), null)
      await render(h('button', { type: 'button' }, 'Sign in'))
      assert.equal(page.card(), null, 'the loading card never fades over sign-in')
      assert.equal(page.dom.window.document.querySelector('button')?.closest('[inert]'), null)
      await page.advance(1_000)
    }
  } finally { await page.close() }
})

test('what the stage covers is out of reach for as long as it is held', async () => {
  const page = await stageDocument()
  const { dom, h, render, stage } = page
  const { EntryHold } = stage
  const app = (waiting: boolean) => [h('button', { id: 'switch', key: 'app', type: 'button' }, 'Switch team'),
    waiting ? h(EntryHold, { identity: DESIGN, key: 'hold' }) : null]
  try {
    await render(app(false))
    const content = dom.window.document.getElementById('switch')!.parentElement!
    assert.equal(content.hasAttribute('inert'), false)
    assert.equal(dom.window.document.documentElement.hasAttribute('data-entry-stage'), false)

    await render(app(true))
    assert.equal(content.hasAttribute('inert'), true, 'no pointer, no keyboard and no screen reader beneath the card')
    assert.equal(page.card()?.closest('[inert]'), null)
    assert.equal(dom.window.document.documentElement.hasAttribute('data-entry-stage'), true)

    // The wait ends on the screen it began on.
    await render(app(false))
    assert.equal(content.hasAttribute('inert'), false, 'the app takes the next click while the card fades')
  } finally { await page.close() }
})

test('a departure keeps the card up over whatever renders beneath, until the page comes back', async () => {
  const page = await stageDocument()
  const { act, dom, h, stage, surface } = page
  const { EntryHold, EntryStageProvider, useEntryDeparting, useEntryDeparture } = stage
  const { ENTRY_STAGE_FADE_MS, ENTRY_STAGE_GRACE_MS, ENTRY_STAGE_SLOW_MS } = surface
  let depart: ReturnType<typeof useEntryDeparture> | undefined
  const Shell = () => {
    depart = useEntryDeparture()
    const departing = useEntryDeparting()
    return departing ? null : h('p', { id: 'shell' }, 'Channels')
  }
  const App = ({ opening }: { opening: boolean }) => h(EntryStageProvider, null, h(Shell),
    opening ? h(EntryHold, { identity: SALES }) : null)
  try {
    await act(async () => page.root.render(h(App, { opening: true })))
    // The switch landed: the document is sent to the team's own address.
    await act(async () => depart!('https://beta.nessie.example/sales/channels'))
    assert.equal(dom.window.document.getElementById('shell'), null, 'the shell does not start again on the way out')
    // The attempt that started it is gone with its screen; the card and its name are not.
    await act(async () => page.root.render(h(App, { opening: false })))
    await page.advance(ENTRY_STAGE_GRACE_MS + ENTRY_STAGE_FADE_MS)
    assert.equal(page.card()?.getAttribute('data-leaving'), null)
    assert.equal(page.card()?.querySelector('h1')?.textContent, 'Sales')
    assert.equal(page.card()?.querySelector('button'), null)

    // The browser never left: the card offers to leave again rather than a dead end.
    const navigations = () => page.errors.filter((message) => /navigation/.test(message)).length
    assert.equal(navigations(), 1)
    await page.advance(ENTRY_STAGE_SLOW_MS)
    const retry = page.card()?.querySelector('button')
    assert.equal(retry?.textContent, 'Try again')
    await act(async () => retry?.dispatchEvent(new dom.window.MouseEvent('click', { bubbles: true })))
    assert.equal(navigations(), 2, 'Try again sends the browser to the same address again')

    await act(async () => {
      dom.window.dispatchEvent(new dom.window.PageTransitionEvent('pageshow', { persisted: false }))
    })
    assert.equal(dom.window.document.getElementById('shell'), null, 'an ordinary pageshow is not a return')
    // Back restored this document from the page cache.
    await act(async () => {
      dom.window.dispatchEvent(new dom.window.PageTransitionEvent('pageshow', { persisted: true }))
    })
    assert.ok(dom.window.document.getElementById('shell'), 'the page a person came back to works again')
    await page.advance(ENTRY_STAGE_GRACE_MS + ENTRY_STAGE_FADE_MS)
    assert.equal(page.card(), null)
  } finally { await page.close() }
})

test('a departure the browser never makes keeps its way out for as long as the document stays', async () => {
  const page = await stageDocument('https://nessie.example/login?code=spent&state=state')
  const { act, h, stage, surface } = page
  const { EntryHold, EntryStageProvider, useEntryDeparture } = stage
  let depart: ReturnType<typeof useEntryDeparture> | undefined
  // The sign-in callback: its code is spent, so its own wait never ends, and
  // its own way out is the sign-in page.
  const startAgain = h('a', { href: '/login' }, 'Start again')
  const Callback = () => {
    depart = useEntryDeparture()
    return h(EntryHold, { actions: startAgain })
  }
  try {
    await act(async () => page.root.render(h(EntryStageProvider, null, h(Callback))))
    await act(async () => depart!('https://acme.nessie.example/design/channels#nessie-handoff=proof', { replace: true }))
    await page.advance(surface.ENTRY_STAGE_SLOW_MS)
    assert.equal(page.card()?.querySelector('button')?.textContent, 'Try again')
    assert.equal(page.card()?.querySelector('a'), null, 'a document that is leaving offers to leave, not to start again')
    // Long after any clock would have let it go.
    await page.advance(10 * 60_000)
    assert.equal(page.card()?.getAttribute('data-leaving'), null)
    assert.equal(page.card()?.querySelector('button')?.textContent, 'Try again')
  } finally { await page.close() }
})

test('a departure that backgrounds the tab shows redirected-to-app copy with Open in browser underneath', async () => {
  const page = await stageDocument('https://app.nessie.example/login')
  const { act, dom, h, stage } = page
  const { EntryHold, EntryStageProvider, useEntryDeparture } = stage
  let depart: ReturnType<typeof useEntryDeparture> | undefined
  const Opener = () => {
    depart = useEntryDeparture()
    return h(EntryHold, { identity: DESIGN })
  }
  try {
    await act(async () => page.root.render(h(EntryStageProvider, null, h(Opener))))
    await act(async () => depart!('https://acme.nessie.example/design/channels', { replace: true }))
    // Simulate iOS Universal Link handing off to the native app and backgrounding Safari.
    Object.defineProperty(dom.window.document, 'visibilityState', { configurable: true, value: 'hidden' })
    await act(async () => {
      dom.window.document.dispatchEvent(new dom.window.Event('visibilitychange'))
    })
    assert.equal(page.card()?.querySelector('h1')?.textContent, 'Design')
    assert.equal(page.card()?.querySelector('.team-opening__message')?.textContent, 'You’ve been redirected to the app.')
    const buttons = [...(page.card()?.querySelectorAll('button') ?? [])].map((button) => button.textContent)
    assert.deepEqual(buttons, ['Open in app', 'Open in browser'])
    assert.ok(!buttons.includes('Try again'))
    // Clicking Open in browser triggers navigation again.
    const navigations = () => page.errors.filter((message) => /navigation/.test(message)).length
    assert.equal(navigations(), 1)
    const openInBrowser = page.card()?.querySelectorAll('button')[1]
    await act(async () => openInBrowser?.dispatchEvent(new dom.window.MouseEvent('click', { bubbles: true })))
    assert.equal(navigations(), 2)
  } finally { await page.close() }
})

test('a change of fragment alone is not a departure', async () => {
  const page = await stageDocument('https://acme.nessie.example/design/channels?view=all')
  const { act, dom, h, render, stage } = page
  const { useEntryDeparting, useEntryDeparture } = stage
  let depart: ReturnType<typeof useEntryDeparture> | undefined
  let departing = true
  const Probe = () => {
    depart = useEntryDeparture()
    departing = useEntryDeparting()
    return null
  }
  try {
    await render(h(Probe))
    await act(async () => depart!('https://acme.nessie.example/design/channels?view=all#thread-4'))
    assert.equal(departing, false)
    assert.equal(page.card(), null)
    assert.equal(dom.window.location.hash, '#thread-4')
  } finally { await page.close() }
})

test('a wait rendered with no stage above it leaves and holds nothing', async () => {
  const page = await stageDocument()
  const { act, dom, h, stage } = page
  const { EntryHold, useEntryDeparting, useEntryDeparture } = stage
  let depart: ReturnType<typeof useEntryDeparture> | undefined
  let departing = true
  const Probe = () => {
    depart = useEntryDeparture()
    departing = useEntryDeparting()
    return h(EntryHold, { identity: DESIGN })
  }
  try {
    await act(async () => page.root.render(h(Probe)))
    assert.equal(dom.window.document.getElementById('root')?.innerHTML, '')
    await act(async () => depart!('https://acme.nessie.example/design/channels#thread-4'))
    assert.equal(departing, false)
  } finally { await page.close() }
})

test('the undecorated desktop window keeps its own controls outside what the stage covers', async () => {
  const page = await stageDocument()
  const { act, dom, h, stage } = page
  // The window controls ask the shell about its window when they mount.
  Object.defineProperty(dom.window, '__TAURI_INTERNALS__', { configurable: true, value: {
    metadata: { currentWindow: { label: 'main' }, currentWebview: { label: 'main', windowLabel: 'main' } },
    invoke: async () => false, transformCallback: () => 1, unregisterCallback: () => undefined,
  } })
  Object.defineProperty(dom.window, '__TAURI_EVENT_PLUGIN_INTERNALS__', { configurable: true, value: {
    unregisterListener: () => undefined,
  } })
  const { DesktopWindowFrame } = await import('../src/layouts/DesktopWindowFrame.js')
  const adapter = {
    isFullscreen: async () => false, isMaximized: async () => false, onResized: async () => () => undefined,
    startResizeDragging: async () => undefined, toggleMaximize: async () => undefined,
  }
  try {
    await act(async () => page.root.render(h(DesktopWindowFrame, { adapter, platform: 'windows' },
      h(stage.EntryStageProvider, null, h('button', { id: 'app', type: 'button' }, 'App'), h(stage.EntryHold)))))
    const frame = dom.window.document.querySelector('.desktop-window-frame')
    assert.ok(frame)
    assert.equal(dom.window.document.getElementById('app')?.parentElement?.hasAttribute('inert'), true)
    for (const chrome of ['.desktop-window-frame-drag', '.desktop-window-frame-controls',
      '.desktop-window-frame-resize']) {
      const part = frame.querySelector(chrome)
      assert.ok(part, chrome)
      assert.equal(part.closest('[inert]'), null, `${chrome} stays within reach during a wait`)
    }
    assert.ok(frame.contains(page.card()), 'the stage is drawn inside the frame, clipped to its silhouette')
    assert.equal(dom.window.document.documentElement.hasAttribute('data-entry-stage'), true)
  } finally { await page.close() }
})


test('an account boundary clears the previous team while same-account holds remain continuous', async () => {
  const page = await stageDocument()
  const { h, act, root, stage } = page
  const { AuthSessionContext } = await import('../src/providers/auth-session-context')
  const draw = (user: string, slot: string, named: boolean) => act(async () => root.render(
    h(AuthSessionContext.Provider, { value: {
      me: { user: { id: user } }, readCurrentAccountSlot: () => slot,
    } as unknown as import('../src/providers/auth-session-context').AuthSessionContextValue },
    h(stage.EntryStageProvider, null, h(stage.EntryHold, { identity: named ? DESIGN : null, wordless: !named }))),
  ))
  try {
    await draw('alice', 'slot-a', true)
    assert.equal(page.card()?.querySelector('h1')?.textContent, DESIGN.name)
    await draw('alice', 'slot-a', false)
    assert.equal(page.card()?.querySelector('h1')?.textContent, DESIGN.name, 'same-account gate handover retains identity')
    await draw('bob', 'slot-b', false)
    assert.equal(page.card()?.textContent?.includes(DESIGN.name), false)
    assert.equal(page.card()?.querySelector('img'), null, 'the old private team picture also disappears')
    await draw('bob', 'slot-b', true)
    await draw('bob', 'replacement-slot', false)
    assert.equal(page.card()?.textContent?.includes(DESIGN.name), false, 'a new sign-in slot is a new authority')
  } finally { await page.close() }
})
