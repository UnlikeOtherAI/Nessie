import assert from 'node:assert/strict'
import test from 'node:test'

import {
  isAttentionMessage,
  isScreenBarMessage,
  isScreenMessage,
  isScreenTransitionMessage,
} from './native-shell-message'
import type { NativeShellMessage } from './native-shell-message'

const VALID_SCREEN: NativeShellMessage = {
  depth: 2,
  hasBack: true,
  path: '/channels/channel_1',
  screenType: 'detail',
  section: 'channels',
  title: 'General',
  type: 'nessie:screen',
}

test('isScreenMessage accepts only a complete nessie:screen bridge message', () => {
  assert.equal(isScreenMessage(VALID_SCREEN), true)
  // Every known section and screen type is accepted.
  for (const section of ['channels', 'comms', 'projects', 'knowledge', 'admin', 'search']) {
    assert.equal(isScreenMessage({ ...VALID_SCREEN, section }), true, section)
  }
  for (const screenType of ['root', 'detail', 'nested', 'tabHost', 'flow']) {
    assert.equal(isScreenMessage({ ...VALID_SCREEN, screenType }), true, screenType)
  }
})

test('isScreenMessage rejects the wrong bridge type', () => {
  // Wrong type — a distinct bridge capability, never the generic route message.
  assert.equal(isScreenMessage({ ...VALID_SCREEN, type: 'nessie:route' }), false)
})

test('isScreenMessage rejects an unrecognized section or screen type', () => {
  assert.equal(isScreenMessage({ ...VALID_SCREEN, section: 'dashboard' }), false)
  assert.equal(isScreenMessage({ ...VALID_SCREEN, screenType: 'modal' }), false)
})

test('isScreenMessage rejects a message missing any required field', () => {
  assert.equal(isScreenMessage({ ...VALID_SCREEN, path: undefined }), false)
  assert.equal(isScreenMessage({ ...VALID_SCREEN, title: undefined }), false)
  assert.equal(isScreenMessage({ ...VALID_SCREEN, depth: undefined }), false)
  assert.equal(isScreenMessage({ ...VALID_SCREEN, hasBack: undefined }), false)
})

test('isAttentionMessage accepts only a nessie:attention message carrying a badges object', () => {
  assert.equal(isAttentionMessage({ type: 'nessie:attention', badges: { channels: 3 } }), true)
  // An empty map is still a valid (all-zero) attention message.
  assert.equal(isAttentionMessage({ type: 'nessie:attention', badges: {} }), true)
  // Wrong type — a distinct bridge capability, never the generic presentation payload.
  assert.equal(isAttentionMessage({ type: 'nessie:team', badges: { channels: 3 } }), false)
  // Missing or malformed badges.
  assert.equal(isAttentionMessage({ type: 'nessie:attention' }), false)
  assert.equal(
    isAttentionMessage({ type: 'nessie:attention', badges: null } as unknown as NativeShellMessage),
    false,
  )
})

test('screen-bar messages use the shared descriptor envelope, including retirement', () => {
  const bar = { title: 'Design review', subtitle: 'Architecture',
    leading: { kind: 'back', label: 'Channels' }, items: [] }
  const valid = { type: 'nessie:screen-bar', contentGeneration: 'document:1', layerKey: 'channels:2:channel', bar }
  assert.equal(isScreenBarMessage(valid), true)
  assert.equal(isScreenBarMessage({ type: 'nessie:screen-bar', contentGeneration: 'document:1', layerKey: null, bar: null }), true)
  assert.equal(isScreenBarMessage({ type: 'nessie:screen-bar', contentGeneration: 'document:1', layerKey: 'shell', bar: null }), true)
  assert.equal(isScreenBarMessage({ ...valid, bar: { ...bar, subtitle: 1 } }), false)
  assert.equal(isScreenBarMessage({ ...valid, bar: { ...bar, items: [{ kind: 'unknown' }] } }), false)
  assert.equal(isScreenBarMessage({ type: 'nessie:screen-bar' }), false)
  assert.equal(isScreenBarMessage({ ...valid, layerKey: undefined }), false)
  assert.equal(isScreenBarMessage({ ...valid, hasDescriptor: true } as never), false)
})

test('a screen-transition message names both ends of the motion and its duration', () => {
  assert.equal(isScreenTransitionMessage({
    type: 'nessie:screen-transition', contentGeneration: 'document:1',
    direction: 'forward',
    durationMs: 300,
    from: 'channels:0:root:channels:/channels',
    to: 'channels:1:channels:channel',
  }), true)
  // A released swipe settles over whatever travel remains, so zero and
  // fractional durations are ordinary — reduced motion is zero.
  assert.equal(isScreenTransitionMessage({
    type: 'nessie:screen-transition', contentGeneration: 'document:1',
    direction: 'back',
    durationMs: 0,
    from: 'a:1:b',
    to: 'a:0:c',
  }), true)
})

test('a malformed screen-transition is refused rather than animating to nowhere', () => {
  const valid = {
    type: 'nessie:screen-transition', contentGeneration: 'document:1',
    direction: 'forward',
    durationMs: 300,
    from: 'a:0:b',
    to: 'a:1:c',
  }
  assert.equal(isScreenTransitionMessage({ ...valid, direction: 'sideways' } as never), false)
  assert.equal(isScreenTransitionMessage({ ...valid, durationMs: Number.NaN } as never), false)
  assert.equal(isScreenTransitionMessage({ ...valid, to: undefined } as never), false)
  assert.equal(isScreenTransitionMessage({ ...valid, type: 'nessie:screen-bar' } as never), false)
})
