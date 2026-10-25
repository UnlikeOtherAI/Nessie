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
  const Harness = () => {
    opening = useOpening()
    return opening.openingTeam
      ? h(TeamOpeningCard, { ...opening.openingTeam, message: 'Opening your team…' })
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
    assert.ok(dom.window.document.querySelector('[role="status"]'), 'document assignment keeps its card until departure')
    assert.equal(opening.isCurrent(documentAttempt!), true)
    // The user remains the same, but Back retires this opening while its
    // source address lookup is unanswered. It must not launch OAuth afterward.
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
    assert.ok(dom.window.document.querySelector('[role="status"]'), 'ordinary pageshow is not cancellation')
    await act(async () => {
      dom.window.dispatchEvent(new dom.window.PageTransitionEvent('pageshow', { persisted: true }))
    })
    assert.equal(dom.window.document.querySelector('[role="status"]'), null, 'Back restores a usable source')
    assert.ok(dom.window.document.querySelector('button'))
    assert.equal(opening.isCurrent(documentAttempt!), false)
    releaseAddress?.(Response.json({ data: { url: 'https://target.nessie.works/target' } }))
    await retiredLaunch
    assert.deepEqual(requests, ['/api/hosts/address'], 'same-account retirement cannot mint a handoff or navigate')

    let routeAttempt: number | null = null
    await act(async () => { routeAttempt = opening!.begin(selected) })
    await act(async () => opening!.complete(documentAttempt!, undefined))
    assert.ok(dom.window.document.querySelector('[role="status"]'), 'an abandoned attempt cannot clear its successor')
    await act(async () => opening!.complete(routeAttempt!, 'route'))
    assert.equal(dom.window.document.querySelector('[role="status"]'), null, 'local/native route completion releases entry')

    let failedAttempt: number | null = null
    await act(async () => { failedAttempt = opening!.begin(selected) })
    await act(async () => opening!.complete(failedAttempt!, undefined))
    assert.equal(dom.window.document.querySelector('[role="status"]'), null, 'a failed or stale launch releases its card')
    assert.ok(dom.window.document.querySelector('button'))

    storeToken('source-bearer')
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

test('the source waiting card owns modal focus and restores source controls when it ends', async () => {
  const dom = new JSDOM('<!doctype html><html><body><button>Source action</button><div id="app"></div></body></html>', {
    url: 'https://rafiki.nessie.works/', pretendToBeVisual: true,
  })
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
  const { TeamOpeningOverlay } = await import('../src/layouts/admin-shell/TeamOpeningOverlay')
  const source = dom.window.document.querySelector('button')!
  source.focus()
  const root = createRoot(dom.window.document.getElementById('app')!)
  try {
    await act(async () => root.render(h(TeamOpeningOverlay, {
      name: 'UnlikeOtherAI', imageUrl: null, message: 'Opening your team…',
    })))
    const panel = dom.window.document.querySelector<HTMLElement>('[role="dialog"]')!
    assert.equal(panel.getAttribute('aria-modal'), 'true', 'assistive technology stays within the waiting surface')
    assert.equal(dom.window.document.activeElement, panel)
    assert.equal(panel.querySelectorAll('button').length, 0, 'waiting adds no action or dismiss control')
    const tab = new dom.window.KeyboardEvent('keydown', { key: 'Tab', bubbles: true, cancelable: true })
    panel.dispatchEvent(tab)
    assert.equal(tab.defaultPrevented, true, 'Tab cannot reach the covered source controls')
    assert.equal(dom.window.document.activeElement, panel)
    const escape = new dom.window.KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true })
    panel.dispatchEvent(escape)
    assert.equal(escape.defaultPrevented, true)
    assert.ok(dom.window.document.querySelector('[role="dialog"]'), 'Escape cannot dismiss an active mutation')
    await act(async () => root.render(null))
    assert.equal(dom.window.document.activeElement, source)
  } finally {
    await act(async () => root.unmount())
    for (const [key, descriptor] of previous) {
      if (descriptor) Object.defineProperty(globalThis, key, descriptor)
      else Reflect.deleteProperty(globalThis, key)
    }
    dom.window.close()
  }
})
