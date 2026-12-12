import type { NativeVoiceCallProvisioning, NativeVoiceCallState } from '../../modules/nessie-voice-call'
import { IDLE_NATIVE_VOICE_CALL_STATE } from '../../modules/nessie-voice-call/src/types'
import type { NativeShellMessage } from './native-shell-message'

/**
 * The WebView half of a native Personal Assistant call.
 *
 * The admin owns the button and the in-call surface; the native side owns the
 * call. Two messages cross in one direction (start, and the two in-call
 * controls) and one event crosses back — deliberately small, because everything
 * that must survive a locked screen or a JS reload lives natively.
 */

export const NATIVE_VOICE_CALL_STATE_EVENT = 'nessie:native-voice-call-state'

export type VoiceCallStartMessage = NativeShellMessage & {
  type: 'nessie:voice-call-start'
  voiceCall: NativeVoiceCallProvisioning
}

export type VoiceCallControlMessage = NativeShellMessage & {
  type: 'nessie:voice-call-end' | 'nessie:voice-call-mute'
  muted?: boolean
}

const isProvisioning = (value: unknown): value is NativeVoiceCallProvisioning => {
  if (typeof value !== 'object' || value === null) return false
  const candidate = value as Record<string, unknown>
  return typeof candidate['ownerKey'] === 'string' && candidate['ownerKey'].length > 0
    && typeof candidate['apiBaseUrl'] === 'string'
    && typeof candidate['token'] === 'string'
    && typeof candidate['tokenExpiresAt'] === 'string'
    && typeof candidate['refreshAfter'] === 'string'
    && typeof candidate['installationId'] === 'string'
    && typeof candidate['agentName'] === 'string'
}

export const isVoiceCallStartMessage = (
  message: NativeShellMessage,
): message is VoiceCallStartMessage =>
  message.type === 'nessie:voice-call-start' && isProvisioning(message.voiceCall)

export const isVoiceCallControlMessage = (
  message: NativeShellMessage,
): message is VoiceCallControlMessage =>
  message.type === 'nessie:voice-call-end' || message.type === 'nessie:voice-call-mute'

/**
 * Publishes native call state into the page.
 *
 * A `CustomEvent` rather than a global the admin polls: the call changes state
 * from CallKit, from the lock screen, and from a cellular call arriving — none
 * of which the page can observe on its own.
 */
export type VoicePage = { ownerKey: string; generation: string }

/** A refusal can arrive before native has a call to publish. A live call owned
 * by the same caller still takes precedence over a rejected duplicate start. */
export const nativeVoiceStartRefused = (ownerKey: string, active: NativeVoiceCallState): NativeVoiceCallState =>
  active.ownerKey === ownerKey && active.phase !== 'idle' ? active : {
    ...IDLE_NATIVE_VOICE_CALL_STATE, ownerKey, phase: 'failed', error: 'call_start_failed',
  }

export const nativeVoiceCallStateScript = (state: NativeVoiceCallState, page: VoicePage, origin: string): string => {
  // Filter before serializing. A queued injection must also check its receiving document.
  if (state.ownerKey !== page.ownerKey) return ''
  return `
if (window.location.origin === ${JSON.stringify(origin)} && window.__nessieContentGeneration === ${JSON.stringify(page.generation)}) {
  window.dispatchEvent(new CustomEvent(${JSON.stringify(NATIVE_VOICE_CALL_STATE_EVENT)}, {
    detail: ${JSON.stringify(state)},
  }));
}`
}
