import { readTeamContentContext, isCurrentTeamContent, type TeamContentContext } from '../../lib/team-content-context'
import { useTeamContentContext } from '../../providers/useTeamContentContext'
import { useEffect, useState } from 'react'

import type { VoiceCallState } from './voice-call-client'

/**
 * The same call, placed by the phone instead of the browser.
 *
 * On a phone the header call button hands off to the native module, which
 * places a real CallKit call: it rings, it appears on the lock screen, it
 * survives the app going away, and it routes to AirPods and CarPlay like any
 * other call. The SPA's only jobs are minting the device credential once and
 * rendering what the native side reports.
 */

const NATIVE_VOICE_CALL_STATE_EVENT = 'nessie:native-voice-call-state'

export type NativeVoiceCallPhase = VoiceCallState['phase']

type NativeVoiceCallState = {
  phase: NativeVoiceCallPhase
  muted: boolean
  error: string | null
  agentName: string | null
  startedAt: number | null
  liveAssistantText: string
  assistantSpeaking: boolean
}

type NativeVoiceWindow = Window & {
  ReactNativeWebView?: { postMessage: (data: string) => void }
  __nessieNativeShell?: { scopedVoiceCall?: boolean; platform?: string }
}

const IDLE: NativeVoiceCallState = {
  phase: 'idle',
  muted: false,
  error: null,
  agentName: null,
  startedAt: null,
  liveAssistantText: '',
  assistantSpeaking: false,
}

/**
 * Whether this shell can place a native call.
 *
 * Both halves must hold: the page is inside the mobile shell, *and* that build
 * carries the calling module. An installed build predating the module has the
 * same header button, so asking the shell rather than assuming is what keeps it
 * working there instead of failing into nothing.
 */
export const nativeVoiceCallPlatform = (): 'android' | 'ios' | null => {
  if (typeof window === 'undefined') return null
  const shell = window as NativeVoiceWindow
  if (!shell.ReactNativeWebView || shell.__nessieNativeShell?.scopedVoiceCall !== true) return null
  const platform = shell.__nessieNativeShell.platform
  return platform === 'android' || platform === 'ios' ? platform : null
}

export const isNativeVoiceCallShell = (): boolean => nativeVoiceCallPlatform() !== null

const post = (message: Record<string, unknown>): void => {
  if (typeof window === 'undefined') return
  ;(window as NativeVoiceWindow).ReactNativeWebView?.postMessage(JSON.stringify(message))
}

export type NativeVoiceCallProvisioning = {
  apiBaseUrl: string
  token: string
  tokenExpiresAt: string
  refreshAfter: string
  installationId: string
  agentName: string
}

const postForCaller = (context: TeamContentContext, message: Record<string, unknown>): void => {
  if (context.key && isCurrentTeamContent(context)) {
    post({ ...message, ownerKey: context.key, generation: context.generation })
  }
}

export const handOffCallToNative = (provisioning: NativeVoiceCallProvisioning, context: TeamContentContext): void => {
  if (context.key && isCurrentTeamContent(context)) {
    const bridge = (window as NativeVoiceWindow).ReactNativeWebView
    if (!bridge) throw new Error('The native voice bridge is unavailable.')
    bridge.postMessage(JSON.stringify({
      type: 'nessie:voice-call-start', voiceCall: { ...provisioning, ownerKey: context.key },
      ownerKey: context.key, generation: context.generation,
    }))
  }
}

export const endNativeCall = (context: TeamContentContext): void => postForCaller(context, { type: 'nessie:voice-call-end' })

export const setNativeCallMuted = (muted: boolean, context: TeamContentContext): void =>
  postForCaller(context, { type: 'nessie:voice-call-mute', muted })

export const useNativeVoiceCallState = (): NativeVoiceCallState => {
  const context = useTeamContentContext()
  const [snapshot, setSnapshot] = useState<{ context: TeamContentContext; state: NativeVoiceCallState } | null>(null)
  useEffect(() => {
    if (!context.key) {
      if (nativeVoiceCallPlatform() === 'android') post({ type: 'nessie:voice-call-observe' })
      return
    }
    const onState = (event: Event): void => {
      const state = (event as CustomEvent<NativeVoiceCallState & { ownerKey: string }>).detail
      if (isCurrentTeamContent(context) && state?.ownerKey === context.key) setSnapshot({ context, state })
    }
    window.addEventListener(NATIVE_VOICE_CALL_STATE_EVENT, onState)
    const observe = () => {
      if (isNativeVoiceCallShell()) postForCaller(context, { type: 'nessie:voice-call-observe' })
    }
    window.addEventListener('nessie:native-shell-info', observe)
    const retire = () => {
      if (nativeVoiceCallPlatform() === 'android') post({ type: 'nessie:voice-call-observe' })
    }
    context.signal.addEventListener('abort', retire, { once: true })
    observe()
    return () => {
      context.signal.removeEventListener('abort', retire)
      window.removeEventListener('nessie:native-shell-info', observe)
      window.removeEventListener(NATIVE_VOICE_CALL_STATE_EVENT, onState)
    }
  }, [context])
  return snapshot && snapshot.context === readTeamContentContext() ? snapshot.state : IDLE
}

/**
 * The native call, rendered through the one in-call surface.
 *
 * A second dialog for the phone would be the fork Rule zero names, so the
 * native state is adapted into the shape `VoiceCallDialog` already reads. The
 * transcript stays empty on purpose: the native side holds it for the record,
 * and the phone's in-call surface is CallKit's, not this dialog's.
 */
export const asVoiceCallState = (native: NativeVoiceCallState): VoiceCallState => ({
  phase: native.phase,
  muted: native.muted,
  error: native.error,
  transcript: [],
  liveUserText: '',
  liveAssistantText: native.liveAssistantText,
  assistantSpeaking: native.assistantSpeaking,
  startedAt: native.startedAt,
  agentName: native.agentName,
  endedFor: null,
})
