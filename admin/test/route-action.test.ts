import assert from 'node:assert/strict'
import test from 'node:test'
import type { NavigateFunction } from 'react-router-dom'
import { createRouteOpener } from '../src/navigation/route-action'
import { readTeamContentContext } from '../src/lib/team-content-context'

const harness = () => {
  const calls: unknown[][] = []
  let key = 'entry-a'
  let active = true
  let transitioning = false
  let settle: () => void = () => undefined
  const finished = new Promise<void>((resolve) => { settle = resolve })
  const open = createRouteOpener(() => ({ location: { key },
    navigate: ((...args: unknown[]) => { calls.push(args) }) as NavigateFunction }), {
    context: readTeamContentContext, current: () => active,
    transitioning: () => transitioning, settled: () => finished,
  })
  return { open, calls, settle, move: () => { key = 'entry-b' }, retire: () => { active = false },
    transition: () => { transitioning = true } }
}

test('person push and replace preserve route state, relative targets and cross-section origin', () => {
  const h = harness()
  h.open('/projects/project?tab=docs', { state: { returnTo: '/channels/channel' } })
  h.open({ pathname: '../next', search: '?filter=open' }, { replace: true, relative: 'path', state: { selected: 3 } })
  assert.deepEqual(h.calls, [
    ['/projects/project?tab=docs', { state: { returnTo: '/channels/channel' } }],
    [{ pathname: '../next', search: '?filter=open' }, { replace: true, relative: 'path', state: { selected: 3 } }],
  ])
})
test('a queued person action waits for settle and the latest selection wins', async () => {
  const h = harness(); h.transition()
  const first = h.open('/projects/first')
  const second = h.open('/projects/second')
  assert.deepEqual(h.calls, [])
  h.settle(); await Promise.all([first, second])
  assert.deepEqual(h.calls, [['/projects/second', undefined]])
})
test('a new location or retired team drops a queued action', async () => {
  for (const mode of ['location', 'team']) {
    const h = harness(); h.transition()
    const pending = h.open('/projects/stale')
    if (mode === 'location') h.move(); else h.retire()
    h.settle(); await pending
    assert.deepEqual(h.calls, [], mode)
  }
})

test('the shared dispatcher retains the caller-bound relative-router adapter', () => {
  const h = harness()
  const calls: unknown[][] = []
  const caller = ((...args: unknown[]) => { calls.push(args) }) as NavigateFunction
  h.open('details', { relative: 'route', replace: true, state: { from: 'row' } }, caller)
  assert.deepEqual(h.calls, [], 'the shell router binding must not resolve the caller relative path')
  assert.deepEqual(calls, [['details', { relative: 'route', replace: true, state: { from: 'row' } }]])
})

test('a multi-write menu adapter shares admission and latest-choice cancellation with ordinary routes', async () => {
  const h = harness(); h.transition()
  const menuWrites: string[] = []
  const pendingMenu = h.open('/channels/thread', { state: { menu: true } }, () => {
    menuWrites.push('replace menu root', 'push detail')
  })
  const latest = h.open('/projects/selected')
  h.settle(); await Promise.all([pendingMenu, latest])
  assert.deepEqual(menuWrites, [], 'a newer ordinary choice cancels the whole queued menu action')
  assert.deepEqual(h.calls, [['/projects/selected', undefined]])
  await h.open('/channels/thread', {}, () => { menuWrites.push('replace menu root', 'push detail') })
  assert.deepEqual(menuWrites, ['replace menu root', 'push detail'])
})
