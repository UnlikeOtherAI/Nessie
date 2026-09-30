import assert from 'node:assert/strict'
import test from 'node:test'
import { SHELL_LAYER_KEY, type ScreenBar, type ScreenBarMessage } from '@nessie/screen-bar'
import {
  currentNativeScreenBar, DEFAULT_NATIVE_SCREEN_BAR_STATE, nativeScreenBarTransitionLanes,
  reduceNativeScreenBar, type NativeScreenBarState,
} from './native-screen-bar-state'

const ROOT = 'channels:0:root:channels:/channels'
const DETAIL = 'channels:1:channels:channel'
const descriptor = (title: string): ScreenBar => ({ title, subtitle: null, leading: null, items: [] })
const publish = (layerKey: string | null, bar: ScreenBar | null) => ({
  kind: 'bar' as const, message: { type: 'nessie:screen-bar', contentGeneration: 'document:1', layerKey, bar } as ScreenBarMessage,
})
const apply = (state: NativeScreenBarState, ...actions: Parameters<typeof reduceNativeScreenBar>[1][]) =>
  actions.reduce(reduceNativeScreenBar, state)
const transition = { kind: 'transition' as const,
  transition: { contentGeneration: 'document:1', direction: 'forward' as const, durationMs: 300, from: ROOT, to: DETAIL } }

test('a push starts before the incoming descriptor exists, then fills without restarting', () => {
  const state = apply(DEFAULT_NATIVE_SCREEN_BAR_STATE, publish(ROOT, descriptor('Channels')), transition)
  assert.equal(nativeScreenBarTransitionLanes(state)?.outgoing?.title, 'Channels')
  assert.equal(nativeScreenBarTransitionLanes(state)?.incoming, null)
  assert.equal(currentNativeScreenBar(state), null)
  const filled = apply(state, publish(DETAIL, descriptor('Design review')))
  assert.equal(nativeScreenBarTransitionLanes(filled)?.incoming?.title, 'Design review')
  assert.equal(filled.currentLayerKey, DETAIL)
  assert.equal(filled.transition, state.transition)
})

test('late outgoing and shell posts cannot steal the incoming screen', () => {
  const state = apply(DEFAULT_NATIVE_SCREEN_BAR_STATE, publish(ROOT, descriptor('Channels')), transition,
    publish(DETAIL, descriptor('Design review')), publish(ROOT, descriptor('Updated Channels')),
    publish(SHELL_LAYER_KEY, descriptor('Shell')))
  assert.equal(state.currentLayerKey, DETAIL)
  assert.equal(currentNativeScreenBar(state)?.title, 'Design review')
  assert.equal(nativeScreenBarTransitionLanes(state)?.outgoing?.title, 'Updated Channels')
  const retiredShell = apply(state, publish(SHELL_LAYER_KEY, null))
  assert.equal(retiredShell.bars.shell, undefined)
  assert.equal(retiredShell.currentLayerKey, DETAIL)
  assert.equal(retiredShell.transition, state.transition)
})

test('retiring a layer removes its bar, and retiring the current layer renders a bare band', () => {
  const state = apply(DEFAULT_NATIVE_SCREEN_BAR_STATE, publish(ROOT, descriptor('Channels')),
    publish(DETAIL, descriptor('Design review')), publish(ROOT, null))
  assert.equal(state.bars[ROOT], undefined)
  assert.equal(currentNativeScreenBar(state), null)
  assert.equal(state.currentLayerKey, ROOT)
})

test('layout retirement clears the current layer and interrupted motion, preserving shell', () => {
  const state = apply(DEFAULT_NATIVE_SCREEN_BAR_STATE, publish(ROOT, descriptor('Channels')), transition,
    publish(SHELL_LAYER_KEY, descriptor('Shell')), publish(null, null))
  assert.equal(currentNativeScreenBar(state), null)
  assert.equal(nativeScreenBarTransitionLanes(state), null)
  assert.equal(state.bars.shell?.title, 'Shell')
  const phone = apply(state, publish(SHELL_LAYER_KEY, null), publish(DETAIL, descriptor('Phone')))
  assert.equal(currentNativeScreenBar(phone)?.title, 'Phone')
  assert.equal(phone.bars.shell, undefined)
})

test('Back keeps both lanes and settles onto the incoming descriptor', () => {
  const state = apply(DEFAULT_NATIVE_SCREEN_BAR_STATE, publish(ROOT, descriptor('Channels')),
    publish(DETAIL, descriptor('Design review')),
    { kind: 'transition', transition: { contentGeneration: 'document:1', direction: 'back', durationMs: 300, from: DETAIL, to: ROOT } })
  assert.equal(state.currentLayerKey, ROOT)
  assert.equal(nativeScreenBarTransitionLanes(state)?.outgoing?.title, 'Design review')
  const settled = apply(state, { kind: 'transition-end' })
  assert.equal(nativeScreenBarTransitionLanes(settled), null)
  assert.equal(currentNativeScreenBar(settled)?.title, 'Channels')
})

test('a new document clears descriptors and an interrupted transition', () => {
  const state = apply(DEFAULT_NATIVE_SCREEN_BAR_STATE, publish(ROOT, descriptor('Channels')), transition,
    publish(SHELL_LAYER_KEY, descriptor('Shell')), { kind: 'document-start' })
  assert.deepEqual(state, { ...DEFAULT_NATIVE_SCREEN_BAR_STATE, retiredDocuments: ['document'] })
  const next = publish(ROOT, descriptor('New document'))
  next.message.contentGeneration = 'next-document:1'
  assert.equal(currentNativeScreenBar(apply(state, next))?.title, 'New document')
})

test('long sessions retain shell and both live transition lanes within the descriptor cap', () => {
  let state = apply(DEFAULT_NATIVE_SCREEN_BAR_STATE, publish(ROOT, descriptor('Channels')),
    publish(DETAIL, descriptor('Design review')), publish(SHELL_LAYER_KEY, descriptor('Shell')), transition)
  for (let index = 0; index < 40; index++) state = apply(state, publish(`admin:1:seen:${index}`, descriptor('Screen')))
  assert.ok(Object.keys(state.bars).length <= 16)
  assert.ok(state.bars[ROOT])
  assert.ok(state.bars[DETAIL])
  assert.ok(state.bars.shell)
  assert.equal(state.currentLayerKey, DETAIL)
})

test('retirement drops retained A bars and rejects replayed A descriptors and transitions', () => {
  const a = apply(DEFAULT_NATIVE_SCREEN_BAR_STATE, publish(SHELL_LAYER_KEY, descriptor('A private')), transition)
  const b = reduceNativeScreenBar(a, { kind: 'bar', message: {
    type: 'nessie:screen-bar', contentGeneration: 'document:2', layerKey: null, bar: null,
  } })
  assert.deepEqual(b.bars, {})
  assert.equal(b.transition, null)
  assert.equal(reduceNativeScreenBar(b, publish(SHELL_LAYER_KEY, descriptor('late A'))), b)
  assert.equal(reduceNativeScreenBar(b, transition), b)
  const reloaded = reduceNativeScreenBar(b, { kind: 'document-start' })
  assert.equal(reduceNativeScreenBar(reloaded, publish(ROOT, descriptor('queued old document'))), reloaded)
  assert.equal(reduceNativeScreenBar(reloaded, { kind: 'bar', message: {
    type: 'nessie:screen-bar', contentGeneration: 'new-document:1', layerKey: ROOT, bar: descriptor('B'),
  } }).contentGeneration, 'new-document:1')
})
