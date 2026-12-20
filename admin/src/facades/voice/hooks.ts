import { useTeamContentContext } from '../../providers/useTeamContentContext'
import { assertCurrentTeamContent, isCurrentTeamContent, type TeamContentContext } from '../../lib/team-content-context'
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { useQuery, useQueryClient } from '@tanstack/react-query'

import type { VoiceCapability } from '@nessie/schemas'

import { getBaseUrl } from '../../lib/api-client'
import { reportAdminFault } from '../../lib/error-reporting-client'
import { threadKeys } from '../threads/keys'
import { voiceKeys } from './keys'
import { useApiClient } from '../../providers/ApiClientProvider'
import { useOptionalAuthSession } from '../../providers/AuthSessionProvider'
import {
  asVoiceCallState,
  endNativeCall,
  handOffCallToNative,
  isNativeVoiceCallShell,
  nativeVoiceCallPlatform,
  setNativeCallMuted,
  useNativeVoiceCallState,
} from './native-voice-call'
import { createVoiceApi } from './voice-api'
import { createVoiceCall, type VoiceCall, type VoiceCallState } from './voice-call-client'
import { drainTranscriptOutbox, drainUsageOutbox } from './voice-usage-outbox'

/**
 * The admin's handle on a live voice call.
 *
 * One call at a time per tab, owned here rather than in a component, so a
 * re-render never restarts it and unmounting the dialog never drops the line.
 */

const IDLE: VoiceCallState = {
  phase: 'idle',
  muted: false,
  error: null,
  transcript: [],
  liveUserText: '',
  liveAssistantText: '',
  assistantSpeaking: false,
  startedAt: null,
  agentName: null,
  endedFor: null,
}

/**
 * Whether this deployment can place voice calls at all.
 *
 * Gates the call control so an instance with no Ledger shows nothing rather
 * than a button that always fails. It answers from deployment configuration,
 * so it is stable for the session and cached accordingly. A screen with no
 * voice target passes `enabled: false` and reads nothing.
 */
export const useVoiceCapability = ({ enabled = true }: { enabled?: boolean } = {}) => {
  const apiClient = useApiClient()
  return useQuery<VoiceCapability>({
    queryKey: voiceKeys.capability,
    queryFn: () => apiClient.get<VoiceCapability>('/api/v1/messaging/voice/capability'),
    enabled,
    staleTime: Infinity,
    retry: false,
  })
}

export const useVoiceCall = () => {
  const apiClient = useApiClient()
  const authSession = useOptionalAuthSession()
  const authSessionRef = useRef(authSession)
  authSessionRef.current = authSession
  const context = useTeamContentContext()
  const [view, setView] = useState<{ context: TeamContentContext; state: VoiceCallState } | null>(null)
  const state = view?.context === context ? view.state : IDLE
  const callRef = useRef<{ context: TeamContentContext; call: VoiceCall } | null>(null)
  const queryClient = useQueryClient()

  const api = useMemo(() => createVoiceApi(apiClient, context), [apiClient, context])

  const ensureCall = useCallback((): VoiceCall => {
    if (callRef.current?.context !== context) {
      callRef.current = { context, call: createVoiceCall({
        api,
        getStreamToken: () => authSessionRef.current?.readCurrentToken() ?? null,
        onState: state => setView({ context, state }),
        // The record is a message like any other; the feed has to be told.
        onRecordWritten: (threadId) => {
          void queryClient.invalidateQueries({ queryKey: threadKeys.messages(threadId) })
        },
        onChatUpdated: (threadId) => {
          void queryClient.invalidateQueries({ queryKey: threadKeys.messages(threadId) })
        },
      }) }
    }
    return callRef.current.call
  }, [api, context, queryClient])

  useEffect(
    () => () => {
      if (callRef.current?.context === context) {
        callRef.current.call.dispose()
        callRef.current = null
      }
    },
    [context],
  )

  /**
   * Replays what a previous visit could not deliver.
   *
   * A tab closed mid-call leaves both spend nobody can attribute and a call
   * with no record — the transcript existed only on that device. This is the
   * one chance to hand both over, so it runs on mount rather than at the next
   * call.
   */
  useEffect(() => {
    const replay = async () => {
      await drainUsageOutbox({ send: (report) => api.reportUsage(report) }, context)
      await drainTranscriptOutbox({ send: async (entry) => {
        await api.submitTranscript(entry.voiceSessionId, entry.lines, entry.durationMs, entry.endedFor)
      } }, context)
    }
    void replay().catch(() => undefined)
  }, [api, context])

  const start = useCallback(async (target?: { agentId: string; threadId: string }) => {
    await ensureCall().start(target)
  }, [ensureCall])

  const end = useCallback(async () => {
    if (callRef.current?.context === context) await callRef.current.call.end()
  }, [context])

  const setMuted = useCallback((muted: boolean) => {
    if (callRef.current?.context === context) callRef.current.call.setMuted(muted)
  }, [context])

  return {
    state,
    start,
    end,
    setMuted,
    isActive: state.phase === 'connecting' || state.phase === 'live' || state.phase === 'ending',
  }
}

/**
 * The Personal Assistant call, placed natively where the shell can.
 *
 * One hook, so the page holds one call object regardless of where the call
 * actually runs: inside the mobile app the button hands off to CallKit and this
 * mirrors what native reports; everywhere else it is the browser call,
 * unchanged. Two hooks would put the branch in the page, and the branch would
 * drift.
 */
export const usePersonalAssistantCall = () => {
  const apiClient = useApiClient()
  const browser = useVoiceCall()
  const context = useTeamContentContext()
  const nativeState = useNativeVoiceCallState()
  const [handOffError, setHandOffError] = useState<string | null>(null)
  const [browserTarget, setBrowserTarget] = useState(false)
  const native = isNativeVoiceCallShell()

  const api = useMemo(() => createVoiceApi(apiClient, context), [apiClient, context])

  const startNative = useCallback(async () => {
    setHandOffError(null)
    let faultCode = 'native_voice_provisioning'
    try {
      const platform = nativeVoiceCallPlatform()
      if (!platform) throw new Error('The native voice bridge is unavailable.')
      const installationId = await api.ensureNativeInstallation(platform, platform === 'android' ? 'Android' : 'iPhone')
      assertCurrentTeamContent(context)
      const token = await api.mintDeviceToken(installationId)
      faultCode = 'native_voice_bridge_handoff'
      // The API origin, not the page's: the admin is served from `app.` and the
      // API from `api.`, and the native side has no relative base to resolve
      // a path against.
      handOffCallToNative({
        agentName: 'Personal Assistant',
        apiBaseUrl: getBaseUrl() || window.location.origin,
        installationId,
        refreshAfter: token.refreshAfter,
        token: token.token,
        tokenExpiresAt: token.expiresAt,
      }, context)
    } catch (error) {
      if (!isCurrentTeamContent(context)) return
      if (faultCode === 'native_voice_bridge_handoff' || navigator.onLine !== false) {
        reportAdminFault(error, 'voice', { faultCode })
      }
      setHandOffError(error instanceof Error ? error.message : 'The call could not be started.')
    }
  }, [api, context])

  const nativeCallState = asVoiceCallState(nativeState)
  const state: VoiceCallState = handOffError
    ? { ...nativeCallState, phase: 'failed', error: handOffError }
    : nativeCallState

  if (!native || browserTarget) return {
    ...browser,
    start: async (target?: { agentId: string; threadId: string }) => {
      if (target) setBrowserTarget(true)
      await browser.start(target)
    },
  }

  return {
    end: async (): Promise<void> => endNativeCall(context),
    isActive: state.phase !== 'idle' && state.phase !== 'failed',
    setMuted: (muted: boolean): void => setNativeCallMuted(muted, context),
    start: async (target?: { agentId: string; threadId: string }): Promise<void> => {
      if (target) {
        setBrowserTarget(true)
        await browser.start(target)
      } else {
        await startNative()
      }
    },
    state,
  }
}
