import assert from 'node:assert/strict'
import test from 'node:test'
import { JSDOM } from 'jsdom'

import type { Team } from '../src/lib/teams'
import type { useTeamOpening } from '../src/layouts/admin-shell/useTeamOpening'

test('source opening owns the chosen identity until route completion, failure or browser return', async () => {
  const dom = new JSDOM('<!doctype html><html><body></body></html>', { url: 'https://rafiki.nessie.works/' })
  const previous = new Map<string, PropertyDescriptor | undefined>()
  const globals = { window: dom.window, document: dom.window.document, navigator: dom.window.navigator,
    IS_REACT_ACT_ENVIRONMENT: true }
  for (const [key, value] of Object.entries(globals)) {
    previous.set(key, Object.getOwnPropertyDescriptor(globalThis, key))
    Object.defineProperty(globalThis, key, { configurable: true, value, writable: true })
  }
  const { act, createElement: h } = await import('react')
  const { createRoot } = await import('react-dom/client')
  const { useTeamOpening: useOpening } = await import('../src/layouts/admin-shell/useTeamOpening')
  const { TeamOpeningCard } = await import('../src/components/primitives/TeamOpeningCard')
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
    await act(async () => {
      dom.window.dispatchEvent(new dom.window.PageTransitionEvent('pageshow', { persisted: false }))
    })
    assert.ok(dom.window.document.querySelector('[role="status"]'), 'ordinary pageshow is not cancellation')
    await act(async () => {
      dom.window.dispatchEvent(new dom.window.PageTransitionEvent('pageshow', { persisted: true }))
    })
    assert.equal(dom.window.document.querySelector('[role="status"]'), null, 'Back restores a usable source')
    assert.ok(dom.window.document.querySelector('button'))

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
  } finally {
    await act(async () => root.unmount())
    for (const [key, descriptor] of previous) {
      if (descriptor) Object.defineProperty(globalThis, key, descriptor)
      else Reflect.deleteProperty(globalThis, key)
    }
    dom.window.close()
  }
})
