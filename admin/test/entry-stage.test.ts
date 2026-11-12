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
  const dom = new JSDOM('<!doctype html><html><body><div id="root"></div><div id="menu"><button>Menu</button></div></body></html>',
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
    IS_REACT_ACT_ENVIRONMENT: true, MutationObserver: dom.window.MutationObserver,
    navigator: dom.window.navigator, window: dom.window,
  }
  const previous = new Map<string, PropertyDescriptor | undefined>()
  for (const [key, value] of Object.entries(values)) {
    previous.set(key, Object.getOwnPropertyDescriptor(globalThis, key))
    Object.defineProperty(globalThis, key, { configurable: true, value, writable: true })
  }
  const React = await import('react')
  ;(globalThis as typeof globalThis & { React: typeof React }).React = React
  const { createRoot } = await import('react-dom/client')
  const stage = await import('../src/layouts/entry/EntryStage.js')
  const root = createRoot(dom.window.document.getElementById('root')!)
  const { act } = React
  return {
    act, dom, errors, h: React.createElement, React, root, stage,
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

test('gates that hand over to one another share one card, which fades off the app once the last lets go', async () => {
  const page = await stageDocument()
  const { h, render, stage } = page
  const { EntryHold, ENTRY_STAGE_FADE_MS, ENTRY_STAGE_GRACE_MS } = stage
  try {
    await render(h(EntryHold))
    const first = page.card()
    assert.ok(first, 'the first hold raises the stage before anything is painted')
    assert.equal(first.getAttribute('data-leaving'), null)
    assert.match(first.textContent ?? '', /Opening your team…/)
    assert.equal(first.querySelector('h1'), null, 'a wait that does not know the team invents none')
    assert.ok(first.querySelector('.team-opening__mark'), 'the picture keeps its place while it is not known')
    assert.equal(first.querySelectorAll('[role="status"]').length, 1)
    assert.equal(first.querySelector('main'), null, 'the stage covers a page that has its own main landmark')

    // The host lookup hands over to the session's wait, which knows the team.
    await render(h('div', null, h(EntryHold, { identity: DESIGN })))
    assert.equal(page.card(), first, 'one element from the first hold onwards: nothing remounts')
    assert.equal(first.querySelector('h1')?.textContent, 'Design')
    assert.equal(first.querySelector('img')?.getAttribute('src'), DESIGN.imageUrl)
    assert.equal(first.querySelector('.team-opening__mark'), null)

    // A gate lets go one commit before the next one holds: the stage does not blink.
    await render(h('p', null, 'Appearance resolved'))
    assert.equal(page.card(), first)
    assert.equal(first.getAttribute('data-leaving'), null)
    await page.advance(ENTRY_STAGE_GRACE_MS - 1)
    await render(h(EntryHold))
    await page.advance(ENTRY_STAGE_GRACE_MS + ENTRY_STAGE_FADE_MS)
    assert.equal(page.card(), first, 'a hold inside the grace keeps the same card up')
    assert.equal(first.querySelector('h1')?.textContent, 'Design', 'and it keeps the name it already had')

    // The app is ready.
    await render(h('p', null, 'Channels'))
    await page.advance(ENTRY_STAGE_GRACE_MS)
    assert.equal(first.getAttribute('data-leaving'), 'true', 'the card fades rather than cuts')
    await page.advance(ENTRY_STAGE_FADE_MS)
    assert.equal(page.card(), null)

    // The next wait in this document starts without the last one's name.
    await render(h(EntryHold))
    assert.equal(page.card()?.querySelector('h1'), null)
  } finally { await page.close() }
})

test('a hold raised during the fade brings the same card straight back', async () => {
  const page = await stageDocument()
  const { h, render, stage } = page
  const { EntryHold, ENTRY_STAGE_GRACE_MS } = stage
  try {
    await render(h(EntryHold))
    const card = page.card()
    await render(null)
    await page.advance(ENTRY_STAGE_GRACE_MS)
    assert.equal(card?.getAttribute('data-leaving'), 'true')
    await render(h(EntryHold))
    assert.equal(page.card(), card)
    assert.equal(card?.getAttribute('data-leaving'), null)
  } finally { await page.close() }
})

test('a way out appears only once the wait has run long, and only while it is still a wait', async () => {
  const page = await stageDocument()
  const { h, render, stage } = page
  const { EntryHold, ENTRY_STAGE_SLOW_MS } = stage
  const signIn = h('button', { type: 'button' }, 'Sign in')
  try {
    await render(h(EntryHold, { actions: signIn }))
    assert.equal(page.card()?.querySelector('button'), null, 'an ordinary wait shows no button')
    await page.advance(ENTRY_STAGE_SLOW_MS - 1)
    assert.equal(page.card()?.querySelector('button'), null)
    await page.advance(1)
    assert.equal(page.card()?.querySelector('button')?.textContent, 'Sign in')
    // An arriving entry offers none, however long it takes.
    await render(h(EntryHold))
    assert.equal(page.card()?.querySelector('button'), null)
    await render(null)
    await page.advance(1_000)
    // A fresh wait starts its own clock.
    await render(h(EntryHold, { actions: signIn }))
    assert.equal(page.card()?.querySelector('button'), null)
  } finally { await page.close() }
})

test('what the stage covers is out of reach, portalled menus included, and focus comes back to a wait that ends where it began', async () => {
  const page = await stageDocument()
  const { act, dom, h, stage } = page
  const { EntryHold, EntryStageProvider } = stage
  const App = ({ waiting }: { waiting: boolean }) => h(EntryStageProvider, null,
    h('button', { id: 'switch', type: 'button' }, 'Switch team'), waiting ? h(EntryHold, { identity: DESIGN }) : null)
  try {
    await act(async () => page.root.render(h(App, { waiting: false })))
    const source = dom.window.document.getElementById('switch')!
    const content = source.parentElement!
    const menu = dom.window.document.getElementById('menu')!
    source.focus()
    assert.equal(content.hasAttribute('inert'), false)

    await act(async () => page.root.render(h(App, { waiting: true })))
    assert.equal(content.hasAttribute('inert'), true, 'no pointer, no keyboard and no screen reader beneath the card')
    assert.equal(menu.hasAttribute('inert'), true, 'a menu portalled beside the app is covered with it')
    assert.equal(page.card()?.hasAttribute('inert'), false)
    assert.equal(dom.window.document.getElementById('root')?.hasAttribute('inert'), false)
    assert.equal(dom.window.document.documentElement.hasAttribute('data-entry-stage'), true)
    // A toast that opens during the wait is covered as well.
    const toast = dom.window.document.createElement('div')
    await act(async () => {
      dom.window.document.body.appendChild(toast)
      await new Promise((resolve) => setTimeout(resolve, 0))
    })
    assert.equal(toast.hasAttribute('inert'), true)
    // A browser drops focus from covered content; jsdom leaves that to the test.
    source.blur()

    // The switch was refused: the wait ends on the screen it began on.
    await act(async () => page.root.render(h(App, { waiting: false })))
    assert.equal(content.hasAttribute('inert'), false, 'the app takes the next click while the card fades')
    assert.equal(menu.hasAttribute('inert'), false)
    assert.equal(toast.hasAttribute('inert'), false)
    assert.equal(dom.window.document.documentElement.hasAttribute('data-entry-stage'), false)
    assert.equal(dom.window.document.activeElement, source)
  } finally { await page.close() }
})

test('something already out of reach is left exactly as it was', async () => {
  const page = await stageDocument()
  const { act, dom, h, stage } = page
  const { EntryHold, EntryStageProvider } = stage
  try {
    const menu = dom.window.document.getElementById('menu')!
    menu.setAttribute('inert', '')
    await act(async () => page.root.render(h(EntryStageProvider, null, h(EntryHold))))
    await act(async () => page.root.render(h(EntryStageProvider, null, null)))
    assert.equal(menu.hasAttribute('inert'), true)
  } finally { await page.close() }
})

test('a wait with no stage above it draws the same card in place', async () => {
  const page = await stageDocument()
  const { act, dom, h, stage } = page
  try {
    await act(async () => page.root.render(h(stage.EntryHold, { identity: DESIGN })))
    assert.equal(page.card(), null)
    const card = dom.window.document.querySelector('main.team-opening')
    assert.ok(card, 'an isolated wait is the page')
    assert.equal(card.getAttribute('aria-busy'), 'true')
    assert.equal(card.querySelector('h1')?.textContent, 'Design')
    assert.match(card.textContent ?? '', /Opening your team…/)
  } finally { await page.close() }
})

test('a departure keeps the card up over whatever renders beneath, until the page comes back', async () => {
  const page = await stageDocument()
  const { act, dom, h, stage } = page
  const { EntryHold, EntryStageProvider, useEntryDeparting, useEntryDeparture,
    ENTRY_STAGE_FADE_MS, ENTRY_STAGE_GRACE_MS } = stage
  let depart: ReturnType<typeof useEntryDeparture> | undefined
  const Shell = () => {
    depart = useEntryDeparture()
    const departing = useEntryDeparting()
    return departing ? null : h('p', { id: 'shell' }, 'Channels')
  }
  const App = ({ opening }: { opening: boolean }) => h(EntryStageProvider, null, h(Shell),
    opening ? h(EntryHold, { identity: DESIGN }) : null)
  try {
    await act(async () => page.root.render(h(App, { opening: true })))
    // The switch landed: the document is sent to the team's own address.
    await act(async () => depart!('https://beta.nessie.example/sales/channels#nessie-handoff=proof',
      { identity: { name: 'Sales', imageUrl: null } }))
    assert.equal(dom.window.document.getElementById('shell'), null, 'the shell does not start again on the way out')
    assert.equal(page.card()?.querySelector('h1')?.textContent, 'Sales', 'the card names where the document is going')
    // The attempt that started it is gone with its screen; the card is not.
    await act(async () => page.root.render(h(App, { opening: false })))
    await page.advance(ENTRY_STAGE_GRACE_MS + ENTRY_STAGE_FADE_MS)
    assert.ok(page.card())
    assert.equal(page.card()?.getAttribute('data-leaving'), null)

    // Back restored this document from the page cache.
    await act(async () => {
      dom.window.dispatchEvent(new dom.window.PageTransitionEvent('pageshow', { persisted: false }))
    })
    assert.equal(dom.window.document.getElementById('shell'), null, 'an ordinary pageshow is not a return')
    await act(async () => {
      dom.window.dispatchEvent(new dom.window.PageTransitionEvent('pageshow', { persisted: true }))
    })
    assert.ok(dom.window.document.getElementById('shell'), 'the page a person came back to works again')
    await page.advance(ENTRY_STAGE_GRACE_MS + ENTRY_STAGE_FADE_MS)
    assert.equal(page.card(), null)
  } finally { await page.close() }
})

test('a change of fragment alone is not a departure', async () => {
  const page = await stageDocument('https://acme.nessie.example/design/channels?view=all')
  const { act, dom, h, stage } = page
  const { EntryStageProvider, useEntryDeparting, useEntryDeparture } = stage
  let depart: ReturnType<typeof useEntryDeparture> | undefined
  let departing = true
  const Probe = () => {
    depart = useEntryDeparture()
    departing = useEntryDeparting()
    return null
  }
  try {
    await act(async () => page.root.render(h(EntryStageProvider, null, h(Probe))))
    await act(async () => depart!('https://acme.nessie.example/design/channels?view=all#thread-4'))
    assert.equal(departing, false)
    assert.equal(page.card(), null)
    assert.equal(dom.window.location.hash, '#thread-4')
  } finally { await page.close() }
})

test('the team an address opens names a wait that does not name one', async () => {
  const page = await stageDocument()
  const { act, h, stage } = page
  const { EntryHold, EntryStageProvider, useEntryAddressIdentity } = stage
  const Address = ({ team }: { team: typeof DESIGN | null | undefined }) => {
    useEntryAddressIdentity(team)
    return null
  }
  const render = (team: typeof DESIGN | null | undefined) => act(async () => page.root.render(
    h(EntryStageProvider, null, h(Address, { team }), h(EntryHold))))
  try {
    await render(DESIGN)
    assert.equal(page.card()?.querySelector('h1')?.textContent, 'Design')
    await render(undefined)
    assert.equal(page.card()?.querySelector('h1')?.textContent, 'Design', 'not knowing yet leaves what is known')
    await render(null)
    assert.equal(page.card()?.querySelector('h1'), null, 'a signed-out address names no team')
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
