import assert from 'node:assert/strict'
import test from 'node:test'
import { JSDOM, VirtualConsole } from 'jsdom'

import type { Team } from '../src/lib/teams'
import type { useTeamOpening } from '../src/layouts/admin-shell/useTeamOpening'

test('source opening owns the chosen identity until route completion, failure or browser return', async () => {
  const browserErrors: string[] = []
  const console = new VirtualConsole()
  console.on('jsdomError', error => browserErrors.push(error.message))
  const dom = new JSDOM('<!doctype html><html><body></body></html>', {
    url: 'https://rafiki.nessie.works/', virtualConsole: console,
  })
  const previous = new Map<string, PropertyDescriptor | undefined>()
  const globals = { window: dom.window, document: dom.window.document, navigator: dom.window.navigator,
    localStorage: dom.window.localStorage,
    IS_REACT_ACT_ENVIRONMENT: true }
  for (const [key, value] of Object.entries(globals)) {
    previous.set(key, Object.getOwnPropertyDescriptor(globalThis, key))
    Object.defineProperty(globalThis, key, { configurable: true, value, writable: true })
  }
  const { act, createElement: h, StrictMode, useEffect } = await import('react')
  const { createRoot } = await import('react-dom/client')
  const { useTeamOpening: useOpening } = await import('../src/layouts/admin-shell/useTeamOpening')
  const { TeamOpeningCard } = await import('../src/components/primitives/TeamOpeningCard')
  const { startTeamSwitchReauthorization } = await import('../src/lib/external-auth')
  const { configureTeamPath } = await import('../src/lib/team-path')
  const { storeToken } = await import('../src/lib/storage')
  const previousFetch = globalThis.fetch
  let opening: ReturnType<typeof useTeamOpening> | undefined
  let authority = 'account-a'
  const Harness = () => {
    opening = useOpening(authority)
    return opening.openingTeam
      ? h(TeamOpeningCard, { identity: { name: opening.openingTeam.name, imageUrl: opening.openingTeam.imageUrl },
        message: 'Opening your team…' })
      : h('button', { type: 'button' }, 'Switch team')
  }
  const root = createRoot(dom.window.document.body)
  const selected: Team = { organizationId: 'target-org', projectId: '', teamId: 'target-team',
    label: 'UnlikeOtherAI', avatarImageUrl: 'https://images.example/selected.png' }
  try {
    await act(async () => root.render(h(Harness)))
    assert.ok(opening)
    let documentAttempt: number | null = null
    await act(async () => { documentAttempt = opening!.begin(selected) })
    assert.notEqual(documentAttempt, null)
    assert.equal(dom.window.document.querySelector('h1')?.textContent, 'UnlikeOtherAI')
    assert.equal(dom.window.document.querySelector('img')?.getAttribute('src'), selected.avatarImageUrl)
    assert.equal(dom.window.document.querySelector('button'), null)
    // Directory updates cannot rename a choice already in flight.
    selected.label = 'Later directory name'
    assert.equal(dom.window.document.querySelector('h1')?.textContent, 'UnlikeOtherAI')
    assert.equal(opening.begin(selected), null, 'a duplicate press cannot start another opening')
    await act(async () => opening!.complete(documentAttempt!, 'document'))
    assert.ok(dom.window.document.querySelector('.team-opening__card'), 'document assignment keeps its card until departure')
    assert.equal(opening.isCurrent(documentAttempt!), true)
    // The user remains the same, but Back retires this opening while its
    // source address lookup is unanswered. It must not launch OAuth afterward.
    storeToken('source-bearer')
    configureTeamPath('/rafiki', 'https://nessie.works')
    let releaseAddress: ((response: Response) => void) | undefined
    const address = new Promise<Response>(resolve => { releaseAddress = resolve })
    const requests: string[] = []
    globalThis.fetch = async input => {
      requests.push(new URL(String(input), 'https://api.nessie.works').pathname)
      return address
    }
    const retiredLaunch = startTeamSwitchReauthorization({ providerId: 'uoa', sourceUserId: 'same-user',
      targetTeam: { organizationId: 'target-org', teamId: 'target-team' }, theme: 'light',
      isCurrent: () => opening!.isCurrent(documentAttempt!) })
    await new Promise(resolve => setTimeout(resolve, 0))
    assert.equal(requests.length, 1)
    await act(async () => {
      dom.window.dispatchEvent(new dom.window.PageTransitionEvent('pageshow', { persisted: false }))
    })
    assert.ok(dom.window.document.querySelector('.team-opening__card'), 'ordinary pageshow is not cancellation')
    await act(async () => {
      dom.window.dispatchEvent(new dom.window.PageTransitionEvent('pageshow', { persisted: true }))
    })
    assert.equal(dom.window.document.querySelector('.team-opening__card'), null, 'Back restores a usable source')
    assert.ok(dom.window.document.querySelector('button'))
    assert.equal(opening.isCurrent(documentAttempt!), false)
    releaseAddress?.(Response.json({ data: { url: 'https://target.nessie.works/target' } }))
    await retiredLaunch
    assert.deepEqual(requests, ['/api/hosts/address'], 'same-account retirement cannot mint a handoff or navigate')

    let routeAttempt: number | null = null
    await act(async () => { routeAttempt = opening!.begin(selected) })
    await act(async () => opening!.complete(documentAttempt!, undefined))
    assert.ok(dom.window.document.querySelector('.team-opening__card'), 'an abandoned attempt cannot clear its successor')
    await act(async () => opening!.complete(routeAttempt!, 'route'))
    assert.equal(dom.window.document.querySelector('.team-opening__card'), null, 'local/native route completion releases entry')

    let failedAttempt: number | null = null
    await act(async () => { failedAttempt = opening!.begin(selected) })
    await act(async () => opening!.complete(failedAttempt!, undefined))
    assert.equal(dom.window.document.querySelector('.team-opening__card'), null, 'a failed or stale launch releases its card')
    assert.ok(dom.window.document.querySelector('button'))

    let previousAccountAttempt: number | null = null
    await act(async () => { previousAccountAttempt = opening!.begin(selected) })
    await act(async () => root.render(h(Harness)))
    assert.equal(opening!.isCurrent(previousAccountAttempt!), true, 'same account keeps its team opening')
    authority = 'account-b'
    await act(async () => root.render(h(Harness)))
    assert.equal(dom.window.document.querySelector('.team-opening__card'), null)
    assert.equal(opening!.isCurrent(previousAccountAttempt!), false, 'another account retires the old opening')
    assert.ok(dom.window.document.querySelector('button'))

    for (const stage of ['address', 'handoff'] as const) {
      let attempt: number | null = null
      await act(async () => { attempt = opening!.begin(selected) })
      const owner = opening
      let release: ((response: Response) => void) | undefined
      let started: (() => void) | undefined
      const held = new Promise<Response>(resolve => { release = resolve })
      const boundary = new Promise<void>(resolve => { started = resolve })
      const paths: string[] = []
      globalThis.fetch = async input => {
        const path = new URL(String(input), 'https://api.nessie.works').pathname
        paths.push(path)
        if (path === (stage === 'address' ? '/api/hosts/address' : '/api/auth/tenant-handoff')) {
          started?.()
          return held
        }
        return Response.json({ data: { url: 'https://target.nessie.works/target' } })
      }
      const launch = startTeamSwitchReauthorization({ providerId: 'uoa', sourceUserId: 'same-user',
        targetTeam: { organizationId: 'target-org', teamId: 'target-team' }, theme: 'light',
        isCurrent: () => owner!.isCurrent(attempt!) })
      await boundary
      await act(async () => root.render(null))
      assert.equal(owner!.isCurrent(attempt!), false, `unmount retires a pending ${stage}`)
      assert.equal(owner!.begin(selected), null, 'an unmounted owner cannot start work or update React state')
      release?.(Response.json({ data: stage === 'address'
        ? { url: 'https://target.nessie.works/target' } : { proof: 'unused-after-unmount' } }))
      await launch
      assert.deepEqual(browserErrors, [], 'an unmounted owner cannot attempt document navigation')
      assert.equal(paths.length, stage === 'address' ? 1 : 2, 'no request or navigation follows the retired boundary')
      await act(async () => root.render(h(Harness)))
    }

    await act(async () => root.render(null))
    const replayed: Array<{ attempt: number; current: (attempt: number) => boolean }> = []
    const StrictHarness = () => {
      const { begin: beginOpening, isCurrent: currentOpening } = useOpening()
      useEffect(() => {
        const attempt = beginOpening(selected)
        if (attempt !== null) replayed.push({ attempt, current: currentOpening })
      }, [beginOpening, currentOpening])
      return null
    }
    await act(async () => root.render(h(StrictMode, null, h(StrictHarness))))
    assert.equal(replayed.length, 2)
    assert.equal(replayed[0]!.current(replayed[0]!.attempt), false, 'StrictMode replay cannot revive the first owner')
    assert.equal(replayed[1]!.current(replayed[1]!.attempt), true)
  } finally {
    globalThis.fetch = previousFetch
    configureTeamPath('')
    await act(async () => root.unmount())
    for (const [key, descriptor] of previous) {
      if (descriptor) Object.defineProperty(globalThis, key, descriptor)
      else Reflect.deleteProperty(globalThis, key)
    }
    dom.window.close()
  }
})

test('a picked team owns modal focus over the screen it was picked on, and gives it back when it ends', async () => {
  const { initializeTestLocalization } = await import('./support/localization-assertions.js')
  await initializeTestLocalization()
  const dom = new JSDOM('<!doctype html><html><body><div id="app"></div></body></html>', {
    // Leaving for another address is not something this document can do.
    url: 'https://rafiki.nessie.works/', pretendToBeVisual: true, virtualConsole: new VirtualConsole(),
  })
  // A browser refuses to focus what is inert; this document has to be told to.
  const focus = dom.window.HTMLElement.prototype.focus
  dom.window.HTMLElement.prototype.focus = function refuseInert(this: HTMLElement, options?: FocusOptions) {
    if (!this.closest('[inert]')) focus.call(this, options)
  }
  // The stage's clock, driven by hand.
  let timers: Array<{ at: number; callback: () => void; id: number }> = []
  let now = 0
  let nextTimer = 1
  dom.window.setTimeout = ((callback: () => void, delay = 0) => {
    const id = nextTimer++
    timers.push({ at: now + delay, callback, id })
    return id
  }) as unknown as typeof dom.window.setTimeout
  dom.window.clearTimeout = ((id: number) => {
    timers = timers.filter((timer) => timer.id !== id)
  }) as unknown as typeof dom.window.clearTimeout
  Object.defineProperty(dom.window, 'matchMedia', { value: () => ({ matches: true,
    addEventListener: () => undefined, removeEventListener: () => undefined }) })
  const globals = { window: dom.window, document: dom.window.document, navigator: dom.window.navigator,
    Element: dom.window.Element, HTMLElement: dom.window.HTMLElement, Node: dom.window.Node,
    MutationObserver: dom.window.MutationObserver, getComputedStyle: dom.window.getComputedStyle.bind(dom.window),
    IS_REACT_ACT_ENVIRONMENT: true }
  const previous = new Map<string, PropertyDescriptor | undefined>()
  for (const [key, value] of Object.entries(globals)) {
    previous.set(key, Object.getOwnPropertyDescriptor(globalThis, key))
    Object.defineProperty(globalThis, key, { configurable: true, value, writable: true })
  }
  const { act, createElement: h } = await import('react')
  const { createRoot } = await import('react-dom/client')
  const { EntryStageProvider, useEntryDeparture } = await import('../src/providers/EntryStageProvider')
  const { ENTRY_STAGE_SLOW_MS } = await import('../src/components/overlays/EntryStageSurface')
  const { TeamOpeningProvider, useSharedTeamOpening } = await import('../src/layouts/admin-shell/TeamOpeningProvider')
  let opening: ReturnType<typeof useSharedTeamOpening> | undefined
  let depart: ReturnType<typeof useEntryDeparture> | undefined
  const Picker = () => {
    opening = useSharedTeamOpening()
    depart = useEntryDeparture()
    return h('button', { id: 'row', type: 'button' }, 'UnlikeOtherAI')
  }
  const root = createRoot(dom.window.document.getElementById('app')!)
  const picked: Team = { organizationId: 'target-org', projectId: '', teamId: 'target-team', label: 'UnlikeOtherAI' }
  try {
    await act(async () => root.render(h(EntryStageProvider, null, h(TeamOpeningProvider, null, h(Picker)))))
    const source = dom.window.document.getElementById('row')!
    source.focus()
    let attempt: number | null = null
    await act(async () => { attempt = opening!.begin(picked) })

    // The stage draws the wait and names the team that was picked.
    const stage = dom.window.document.querySelector('.entry-stage')
    assert.equal(stage?.querySelector('h1')?.textContent, 'UnlikeOtherAI')
    assert.equal(source.closest('[inert]') !== null, true, 'the picker is out of reach beneath the card')

    // The blocking overlay owns focus for it, and draws nothing of its own.
    const panel = dom.window.document.querySelector<HTMLElement>('[role="dialog"]')!
    assert.equal(panel.getAttribute('aria-modal'), 'true', 'assistive technology stays with the wait')
    assert.equal(panel.getAttribute('aria-label'), 'Opening your team…')
    assert.equal(panel.textContent, '', 'the stage is what a person sees')
    assert.equal(panel.closest('[inert]'), null)
    assert.equal(dom.window.document.activeElement, panel)
    const tab = new dom.window.KeyboardEvent('keydown', { key: 'Tab', bubbles: true, cancelable: true })
    panel.dispatchEvent(tab)
    assert.equal(tab.defaultPrevented, true, 'Tab cannot reach the covered picker')
    assert.equal(dom.window.document.activeElement, panel)
    const escape = new dom.window.KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true })
    panel.dispatchEvent(escape)
    assert.equal(escape.defaultPrevented, true)
    assert.ok(dom.window.document.querySelector('[role="dialog"]'), 'Escape cannot dismiss a switch in flight')

    // The switch was refused: the wait ends on the screen it began on.
    await act(async () => opening!.complete(attempt!, undefined))
    assert.equal(dom.window.document.querySelector('[role="dialog"]'), null)
    assert.equal(source.closest('[inert]'), null)
    assert.equal(dom.window.document.activeElement, source, 'focus returns to the row that was picked')

    // A switch that lands sends the document to the team's address.
    await act(async () => { attempt = opening!.begin(picked) })
    await act(async () => {
      depart!('https://target.nessie.works/target/channels')
      opening!.complete(attempt!, 'document')
    })
    assert.equal(dom.window.document.querySelector('.entry-stage h1')?.textContent, 'UnlikeOtherAI')
    assert.ok(dom.window.document.querySelector('[role="dialog"]'), 'the wait owns focus while it is only a wait')

    // The browser does not go. Once the card offers its way out the focus
    // owner gives way, or the keyboard could never reach it.
    now += ENTRY_STAGE_SLOW_MS
    for (const timer of timers.filter((candidate) => candidate.at <= now)) {
      timers = timers.filter((candidate) => candidate !== timer)
      await act(async () => timer.callback())
    }
    const retry = dom.window.document.querySelector<HTMLElement>('.entry-stage button')
    assert.equal(retry?.textContent, 'Try again')
    assert.equal(dom.window.document.querySelector('[role="dialog"]'), null)
    assert.equal(source.closest('[inert]') !== null, true, 'the screen beneath stays out of reach')
    assert.notEqual(dom.window.document.activeElement, source, 'focus is not handed to a covered screen')
    retry?.focus()
    assert.equal(dom.window.document.activeElement, retry)
  } finally {
    await act(async () => root.unmount())
    for (const [key, descriptor] of previous) {
      if (descriptor) Object.defineProperty(globalThis, key, descriptor)
      else Reflect.deleteProperty(globalThis, key)
    }
    dom.window.close()
  }
})
