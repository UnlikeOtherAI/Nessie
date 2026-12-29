import assert from 'node:assert/strict'
import test from 'node:test'
import { createElement as h, lazy, Suspense } from 'react'
import { mountPhoneNavigationViewport } from './support/phone-navigation-viewport-harness'
import { isStackTransitioning, whenStackSettled } from '../src/navigation/transition-state'

// Interruption and visibility (docs/navigation/overview.md §13): a navigation that
// lands mid-slide settles the running slide first; a hidden document never
// holds a half-finished pose.

test('Sessions to a slow People page never announces the retained Computers heading', async () => {
  let release!: () => void
  const waiting = new Promise<void>(resolve => { release = resolve })
  const People = lazy(async () => {
    await waiting
    return { default: () => h('h1', null, 'People') }
  })
  const harness = await mountPhoneNavigationViewport('/admin/computers', {
    renderRoute: path => h(Suspense, { fallback: h('div', { 'data-route-loading': '' }) },
      path === '/admin/people' ? h(People) : h('h1', null, path.endsWith('/sessions') ? 'Sessions' : 'Computers')),
  })
  try {
    const status = harness.container.querySelector('[data-navigation-announcer]')!
    await harness.goTo('/admin/computers/sessions')
    await harness.flush(450)
    await harness.goTo('/admin/people')
    await harness.flush(450)
    await harness.flush(200)
    const current = harness.layer('current')!
    assert.ok(current.querySelector('[data-route-loading]'))
    assert.equal(current.querySelector('h1')?.textContent, 'Computers', 'React retained the old subtree')
    assert.equal(status.textContent, '')
    await harness.render(release)
    assert.equal(current.querySelector('h1')?.textContent, 'People')
    assert.equal(status.textContent, 'People')
  } finally { await harness.unmount() }
})

test('settlement waits through preparing, motion and the incoming stage becoming interactive', async () => {
  const harness = await mountPhoneNavigationViewport('/channels/channel_a')
  try {
    await harness.setStage(true)
    const viewport = harness.container.querySelector('[data-phone-navigation-viewport]')
    assert.equal(viewport?.getAttribute('data-phone-navigation-phase'), 'preparing')
    assert.equal(harness.layer('incoming')?.hasAttribute('inert'), true)
    assert.equal(isStackTransitioning(), true, 'preparing is already in flight')
    let settled = false
    const wait = whenStackSettled().then(() => { settled = true })
    await harness.flush()
    assert.equal(settled, false)
    await harness.paintFrame()
    await harness.paintFrame()
    assert.equal(viewport?.getAttribute('data-phone-navigation-phase'), 'running')
    assert.equal(settled, false, 'changing phase never releases a waiter')
    await harness.flush(450)
    await wait
    assert.equal(harness.layer('current')?.getAttribute('data-phone-navigation-route'), 'stage:inspector')
    assert.equal(harness.layer('current')?.hasAttribute('inert'), false)
    assert.equal(isStackTransitioning(), false)
  } finally { await harness.unmount() }
})

test('a navigation arriving mid-slide settles the running slide before starting its own', async () => {
  const harness = await mountPhoneNavigationViewport('/channels')
  await harness.goTo('/channels/channel_a', false)
  await harness.paintFrame()
  await harness.paintFrame()
  const viewport = harness.container.querySelector('[data-phone-navigation-viewport]')
  assert.equal(viewport?.getAttribute('data-phone-navigation-phase'), 'running')

  // Back lands while the push is still running.
  await harness.historyBack()
  // The push was settled (its entries committed) and the pop runs from a
  // clean stack: the detail leaves over the retained root.
  assert.equal(viewport?.getAttribute('data-phone-navigation-direction'), 'back')
  assert.equal(harness.layer('outgoing')?.getAttribute('data-phone-navigation-route'), 'channels:channel')
  assert.equal(harness.layer('incoming')?.getAttribute('data-phone-navigation-route'), 'root:channels:/channels')
  await harness.flush(450)
  assert.equal(harness.layer('current')?.getAttribute('data-phone-navigation-route'), 'root:channels:/channels')
  assert.equal(harness.container.querySelectorAll('[data-phone-navigation-layer]').length, 1)
  await harness.unmount()
})

test('a forward push started while the document is hidden commits at once without animation frames', async () => {
  const harness = await mountPhoneNavigationViewport('/channels')
  const descriptor = Object.getOwnPropertyDescriptor(document, 'visibilityState')
  Object.defineProperty(document, 'visibilityState', { configurable: true, get: () => 'hidden' })
  try {
    // Hidden documents never fire requestAnimationFrame, so do not paint frames.
    await harness.goTo('/channels/channel_a', false)
    await harness.flush(20)
    const viewport = harness.container.querySelector('[data-phone-navigation-viewport]')
    assert.equal(viewport?.getAttribute('data-phone-navigation-phase'), null, 'no slide is left preparing or running')
    const current = harness.layer('current')
    assert.equal(current?.getAttribute('data-phone-navigation-route'), 'channels:channel')
    assert.equal(current?.hasAttribute('inert'), false)
    assert.equal(current?.getAttribute('aria-hidden'), null)
  } finally {
    if (descriptor) Object.defineProperty(document, 'visibilityState', descriptor)
    else delete (document as { visibilityState?: unknown }).visibilityState
  }
  await harness.unmount()
})

test('hiding the document while preparing a forward push finishes it without animation frames', async () => {
  const harness = await mountPhoneNavigationViewport('/channels')
  await harness.goTo('/channels/channel_a', false)
  const viewport = harness.container.querySelector('[data-phone-navigation-viewport]')
  assert.equal(viewport?.getAttribute('data-phone-navigation-phase'), 'preparing')
  const descriptor = Object.getOwnPropertyDescriptor(document, 'visibilityState')
  Object.defineProperty(document, 'visibilityState', { configurable: true, get: () => 'hidden' })
  try {
    await harness.render(() => { document.dispatchEvent(new window.Event('visibilitychange')) })
    assert.equal(viewport?.getAttribute('data-phone-navigation-phase'), null)
    const current = harness.layer('current')
    assert.equal(current?.getAttribute('data-phone-navigation-route'), 'channels:channel')
    assert.equal(current?.hasAttribute('inert'), false)
    assert.equal(current?.getAttribute('aria-hidden'), null)
  } finally {
    if (descriptor) Object.defineProperty(document, 'visibilityState', descriptor)
    else delete (document as { visibilityState?: unknown }).visibilityState
  }
  await harness.unmount()
})

test('a forward push recovers from preparing if animation frames never fire', async () => {
  const harness = await mountPhoneNavigationViewport('/channels')
  try {
    await harness.goTo('/channels/channel_a', false)
    const viewport = harness.container.querySelector('[data-phone-navigation-viewport]')
    assert.equal(viewport?.getAttribute('data-phone-navigation-phase'), 'preparing')
    await harness.flush(200)
    assert.equal(viewport?.getAttribute('data-phone-navigation-phase'), 'running')
    await harness.flush(450)
    assert.equal(viewport?.getAttribute('data-phone-navigation-phase'), null)
    const current = harness.layer('current')
    assert.equal(current?.getAttribute('data-phone-navigation-route'), 'channels:channel')
    assert.equal(current?.hasAttribute('inert'), false)
  } finally {
    await harness.unmount()
  }
})

test('hiding the document mid-slide finishes it', async () => {
  const harness = await mountPhoneNavigationViewport('/channels')
  await harness.goTo('/channels/channel_a', false)
  await harness.paintFrame()
  await harness.paintFrame()
  const viewport = harness.container.querySelector('[data-phone-navigation-viewport]')
  assert.equal(viewport?.getAttribute('data-phone-navigation-phase'), 'running')
  const descriptor = Object.getOwnPropertyDescriptor(document, 'visibilityState')
  Object.defineProperty(document, 'visibilityState', { configurable: true, get: () => 'hidden' })
  try {
    await harness.render(() => { document.dispatchEvent(new window.Event('visibilitychange')) })
    assert.equal(viewport?.getAttribute('data-phone-navigation-phase'), null)
    assert.equal(harness.layer('current')?.getAttribute('data-phone-navigation-route'), 'channels:channel')
  } finally {
    if (descriptor) Object.defineProperty(document, 'visibilityState', descriptor)
    else delete (document as { visibilityState?: unknown }).visibilityState
  }
  await harness.unmount()
})
