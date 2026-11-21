import assert from 'node:assert/strict'
import test from 'node:test'

import {
  isVoiceCallControlMessage,
  isVoiceCallStartMessage,
  nativeVoiceStartRefused,
  nativeVoiceCallStateScript,
  NATIVE_VOICE_CALL_STATE_EVENT,
} from './native-voice-call'

const provisioning = {
  ownerKey: 'caller-A',
  agentName: 'Personal Assistant',
  apiBaseUrl: 'https://api.nessie.works',
  installationId: '8f2e6d9a-1c3b-4a5e-9f70-2b6c8d1e4a30',
  refreshAfter: '2026-09-03T11:30:00.000Z',
  token: 'nvc1_abc',
  tokenExpiresAt: '2026-09-03T12:00:00.000Z',
}

test('a complete provisioning payload is accepted', () => {
  assert.equal(
    isVoiceCallStartMessage({ type: 'nessie:voice-call-start', voiceCall: provisioning }),
    true,
  )
})

test('a start message missing the API origin is refused', () => {
  // The admin is served from `app.` and the API from `api.`; the native side
  // has no relative base to resolve a path against, so a payload without one
  // would produce a call that fails at its first request rather than here.
  const withoutOrigin: Record<string, unknown> = { ...provisioning }
  delete withoutOrigin['apiBaseUrl']
  assert.equal(
    isVoiceCallStartMessage({ type: 'nessie:voice-call-start', voiceCall: withoutOrigin }),
    false,
  )
})

test('a start message with no payload at all is refused', () => {
  assert.equal(isVoiceCallStartMessage({ type: 'nessie:voice-call-start' }), false)
  assert.equal(
    isVoiceCallStartMessage({ type: 'nessie:voice-call-start', voiceCall: null }),
    false,
  )
})

test('another bridge message is not a call', () => {
  assert.equal(isVoiceCallStartMessage({ type: 'nessie:haptic', haptic: 'light' }), false)
  assert.equal(isVoiceCallControlMessage({ type: 'nessie:haptic' }), false)
})

test('both in-call controls are recognised', () => {
  assert.equal(isVoiceCallControlMessage({ type: 'nessie:voice-call-end' }), true)
  assert.equal(isVoiceCallControlMessage({ type: 'nessie:voice-call-mute', muted: true }), true)
})

test('a refused start displays failure to the initiating caller and preserves their active call', () => {
  const active = { ownerKey: 'caller-A', agentName: 'Private agent', assistantSpeaking: true,
    error: null, liveAssistantText: 'Private text', muted: false, phase: 'live' as const, startedAt: 12 }
  assert.equal(nativeVoiceStartRefused('caller-A', active), active)
  const refused = nativeVoiceStartRefused('caller-B', active)
  assert.equal(refused.phase, 'failed')
  assert.ok(refused.error)
  assert.equal(refused.ownerKey, 'caller-B')
  assert.equal(refused.liveAssistantText, '')
  assert.equal(refused.agentName, null)
  assert.equal(nativeVoiceCallStateScript(refused, { ownerKey: 'caller-A', generation: 'later' }, 'https://admin.test'), '')
})

test('state is serialized only for the active caller and checked against the receiving document', () => {
  const state = { ownerKey: 'caller-A', agentName: 'Personal Assistant', assistantSpeaking: true, error: null, liveAssistantText: 'Hello',
    muted: false, phase: 'live' as const, startedAt: 123 }
  const page = { ownerKey: 'caller-A', generation: 'original-tab' }
  assert.equal(nativeVoiceCallStateScript(state, { ...page, ownerKey: 'caller-B' }, 'https://admin.test'), '')
  const script = nativeVoiceCallStateScript(state, page, 'https://admin.test')
  for (const [origin, generation, expected] of [
    ['https://admin.test', 'original-tab', true], ['https://admin.test', 'new-tab', false],
    ['https://other.test', 'original-tab', false],
  ] as const) {
    let delivered = false
    new Function('window', 'CustomEvent', script)({ location: { origin }, __nessieContentGeneration: generation,
      dispatchEvent: (event: Event) => { delivered = event.type === NATIVE_VOICE_CALL_STATE_EVENT } }, Event)
    assert.equal(delivered, expected)
  }
})
