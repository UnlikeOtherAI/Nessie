import {
  useCallback,
  useEffect,
  useReducer,
  useRef,
  useState,
  type PropsWithChildren,
} from 'react'
import { useLocation } from 'react-router-dom'
import { useConsumedIntents } from '../navigation/intent'
import { parseChannelId, parseUserId, type CallIncomingEvent } from '@nessie/schemas'
import { ApiClientError } from '@nessie/client-core'
import { IncomingCallDialog, type IncomingCallPresentation } from '../components/shared/IncomingCallDialog'
import { mapAcceptResponse, isWithinCallQuietHours } from '../facades/calls/call-presentation'
import {
  initialIncomingCallState,
  hydrateIncomingCallCaller,
  liveIncomingCalls,
  reduceIncomingCallEvent,
  type IncomingCallState,
} from '../facades/calls/incoming-call-reducer'
import {
  parseIncomingCallEvent,
  resolveRingIntent,
} from '../facades/calls/incoming-call-stream'
import { useEventStream } from '../facades/realtime/event-stream'
import type { EventStreamConnection } from '../facades/realtime/event-stream-fanout'
import type { CallRecord } from '../lib/api-client'
import { parseChannelIdFromPath } from '../lib/channel-route'
import { isDesktopApp } from '../lib/desktop'
import { haptic, stopHaptic } from '../lib/haptics'
import { isReactNativeWebView } from '../lib/native-shell'
import { openExternalUrl } from '../lib/open-external-url'
import type { SseFrame } from '../lib/sse'
import { runInTeamContent } from '../lib/team-content-context'
import { useApiClient } from './ApiClientProvider'
import { useAuthSession } from './AuthSessionProvider'
import { useFocusMode } from './FocusModeProvider'
import { useTeamContentContext } from './useTeamContentContext'

type ReducerAction =
  | { type: 'event'; value: Parameters<typeof reduceIncomingCallEvent>[1] }
  | { type: 'hydrate'; value: Parameters<typeof hydrateIncomingCallCaller>[1] }
  | { type: 'reset' }

type PresentedCall = {
  call: CallIncomingEvent
  presentation: Exclude<IncomingCallPresentation, 'ringing'>
}

type CallAcceptResponse = CallRecord & {
  code?: 'CALL_ALREADY_ACCEPTED'
}

const initialReducer = (): IncomingCallState => initialIncomingCallState()

const incomingCallReducer = (state: IncomingCallState, action: ReducerAction): IncomingCallState => {
  if (action.type === 'reset') return initialIncomingCallState()
  if (action.type === 'hydrate') return hydrateIncomingCallCaller(state, action.value)
  return reduceIncomingCallEvent(state, action.value)
}

const asIncomingCall = (call: CallRecord): CallIncomingEvent | null => {
  if (!call.meetingUri || !call.ringExpiresAt) return null
  return {
    callId: call.id,
    caller: {
      avatarUrl: null,
      displayName: call.startedByDisplayName,
      id: parseUserId(call.startedById),
    },
    channelId: parseChannelId(call.channelId),
    channelName: call.channelName,
    expiresAt: call.ringExpiresAt,
    meetingUri: call.meetingUri,
    revision: call.revision,
  }
}

const isLiveInviteFor = (call: CallRecord, userId: string, now: number): boolean =>
  (call.status === 'ringing' || call.status === 'active')
  && Boolean(call.ringExpiresAt && Date.parse(call.ringExpiresAt) > now)
  && call.invites.some((invite) => invite.userId === userId && invite.state === 'ringing')

const useRingtone = (enabled: boolean): void => {
  const contextRef = useRef<AudioContext | null>(null)
  const [ready, setReady] = useState(false)

  useEffect(() => {
    const activate = () => {
      if (contextRef.current) return
      if (!('AudioContext' in window)) return
      const context = new AudioContext()
      contextRef.current = context
      void context.resume().then(
        () => setReady(context.state === 'running'),
        () => setReady(false),
      )
    }
    window.addEventListener('keydown', activate, { once: true })
    window.addEventListener('pointerdown', activate, { once: true })
    return () => {
      window.removeEventListener('keydown', activate)
      window.removeEventListener('pointerdown', activate)
      contextRef.current?.close().catch(() => undefined)
      contextRef.current = null
    }
  }, [])

  useEffect(() => {
    const context = contextRef.current
    if (!enabled || !ready || !context || context.state !== 'running') return

    const oscillator = context.createOscillator()
    const gain = context.createGain()
    oscillator.frequency.value = 440
    gain.gain.value = 0.05
    oscillator.connect(gain).connect(context.destination)
    oscillator.start()
    // Native has no repeating-pattern haptic, only one-shot notifications, so
    // a ring is a single `warning` there; the web keeps its own repeating
    // vibrate pattern via the same helper's browser fallback.
    haptic('warning')
    return () => {
      stopHaptic()
      oscillator.stop()
      oscillator.disconnect()
      gain.disconnect()
    }
  }, [enabled, ready])
}

const CALL_INTENTS = ['incomingCall', 'acceptCall'] as const

/**
 * Rings the phone off the one shared `/api/events/stream` connection
 * (`facades/realtime/event-stream.ts`). A replayed ring is reconciled against
 * the live call route before it can make sound; an event stream proves
 * delivery, never that a stale ring still deserves attention.
 */
export const IncomingCallProvider = ({ children }: PropsWithChildren) => {
  const apiClient = useApiClient()
  const { me, token } = useAuthSession()
  const { focusModeEnabled } = useFocusMode()
  const location = useLocation()
  const content = useTeamContentContext()
  const currentUserId = me?.user.id ?? null
  const [state, dispatch] = useReducer(incomingCallReducer, undefined, initialReducer)
  const [now, setNow] = useState(Date.now())
  const [deepLinkedCall, setDeepLinkedCall] = useState<CallIncomingEvent | null>(null)
  const [presentedCall, setPresentedCall] = useState<PresentedCall | null>(null)
  const [dismissedCallIds, setDismissedCallIds] = useState<Set<string>>(() => new Set())
  const [pending, setPending] = useState(false)
  const [verifiedSoundCallId, setVerifiedSoundCallId] = useState<string | null>(null)

  useEffect(() => {
    const interval = window.setInterval(() => setNow(Date.now()), 1_000)
    return () => window.clearInterval(interval)
  }, [])

  useEffect(() => {
    dispatch({ type: 'reset' })
    setDeepLinkedCall(null)
    setPresentedCall(null)
    setDismissedCallIds(new Set())
    setVerifiedSoundCallId(null)
  }, [content.generation, currentUserId])

  const verifyLiveRing = useCallback(async (incoming: CallIncomingEvent): Promise<void> => {
    if (!currentUserId || content.key === null) return
    try {
      const call = await runInTeamContent(content, () =>
        apiClient.get<CallRecord>(`/api/channels/${incoming.channelId}/call`))
      if (call && call.id === incoming.callId && call.channelId === incoming.channelId) {
        if (isLiveInviteFor(call, currentUserId, Date.now())) {
          dispatch({
            type: 'hydrate',
            value: {
              callId: call.id,
              caller: {
                avatarUrl: null,
                displayName: call.startedByDisplayName,
                id: parseUserId(call.startedById),
              },
              revision: call.revision,
            },
          })
          setVerifiedSoundCallId(incoming.callId)
        }
      }
    } catch {
      // A future event or reconnect will repair an unavailable call lookup.
    }
  }, [apiClient, content, currentUserId])

  const onFrame = useCallback((frame: SseFrame, connection: EventStreamConnection): void => {
    if (!currentUserId || !frame.id) return
    const event = parseIncomingCallEvent(frame)
    if (!event) return
    const receivedAt = Date.now()
    dispatch({
      type: 'event',
      value: { currentUserId, event, eventId: frame.id, now: receivedAt },
    })
    if (event.event !== 'call.incoming') return
    const intent = resolveRingIntent({ call: event.data, connection, now: receivedAt })
    if (intent === 'verify') {
      void verifyLiveRing(event.data)
    } else if (intent === 'ring') {
      setVerifiedSoundCallId(event.data.callId)
      void verifyLiveRing(event.data)
    }
  }, [currentUserId, verifyLiveRing])

  useEventStream({ enabled: Boolean(token && currentUserId), onFrame })

  const incomingCalls = liveIncomingCalls(state, now)
  const currentIncomingCall = incomingCalls.find((call) => !dismissedCallIds.has(call.callId)) ?? null
  const displayedCall = presentedCall?.call ?? deepLinkedCall ?? currentIncomingCall
  const presentation: IncomingCallPresentation = presentedCall?.presentation ?? 'ringing'
  const quietHours = me?.user.preferences?.pushQuietHours
  const attentionMuted = focusModeEnabled
    || Boolean(quietHours && isWithinCallQuietHours(quietHours, new Date(now)))
  const ringtoneEnabled = Boolean(
    displayedCall
    && presentation === 'ringing'
    && verifiedSoundCallId === displayedCall.callId
    && !attentionMuted,
  )
  useRingtone(ringtoneEnabled)

  const closeDialog = () => {
    if (displayedCall) {
      setDismissedCallIds((current) => new Set([...current, displayedCall.callId]))
    }
    setDeepLinkedCall(null)
    setPresentedCall(null)
    setVerifiedSoundCallId(null)
  }

  const acceptCall = () => {
    if (!displayedCall || pending) return
    const target = displayedCall
    if (isDesktopApp() || isReactNativeWebView()) {
      void openExternalUrl(target.meetingUri)
    }
    setPending(true)
    void apiClient.post<CallAcceptResponse>(`/api/calls/${target.callId}/accept`, {}).then(
      (result) => setPresentedCall({ call: target, presentation: mapAcceptResponse(result.code) }),
      (error: unknown) => setPresentedCall({
        call: target,
        presentation: mapAcceptResponse(error instanceof ApiClientError ? error.code : undefined),
      }),
    ).finally(() => setPending(false))
  }

  const declineCall = () => {
    if (!displayedCall || pending) return
    const target = displayedCall
    setPending(true)
    void apiClient.post<CallRecord>(`/api/calls/${target.callId}/decline`, {}).then(
      () => closeDialog(),
      (error: unknown) => setPresentedCall({
        call: target,
        presentation: mapAcceptResponse(error instanceof ApiClientError ? error.code : undefined),
      }),
    ).finally(() => setPending(false))
  }

  const joinExternally = () => {
    if (displayedCall && (isDesktopApp() || isReactNativeWebView())) {
      void openExternalUrl(displayedCall.meetingUri)
    }
  }

  // `?incomingCall=` / `?acceptCall=` on a channel path are the push
  // notification's intents (docs/navigation/overview.md §8): consumed once the channel
  // and the signed-in user are known, then stripped, so Back never re-rings.
  const channelId = parseChannelIdFromPath(location.pathname)
  const callIntent = useConsumedIntents(CALL_INTENTS, {
    enabled: channelId !== null && currentUserId !== null,
  })
  const { acceptCall: acceptCallId, incomingCall: incomingCallId } = callIntent.values
  useEffect(() => {
    const requestedCallId = acceptCallId ?? incomingCallId
    if (!requestedCallId || !channelId || !currentUserId || content.key === null) return

    let cancelled = false
    const consumeUrlIntent = async () => {
      const call = await runInTeamContent(content, () =>
        apiClient.get<CallRecord | null>(`/api/channels/${channelId}/call`))
      if (cancelled || !call || call.id !== requestedCallId) return
      const incoming = asIncomingCall(call)
      if (!incoming) return
      if (acceptCallId) {
        try {
          const result = await apiClient.post<CallAcceptResponse>(`/api/calls/${call.id}/accept`, {})
          if (!cancelled) setPresentedCall({ call: incoming, presentation: mapAcceptResponse(result.code) })
        } catch (error) {
          if (!cancelled) setPresentedCall({
            call: incoming,
            presentation: mapAcceptResponse(error instanceof ApiClientError ? error.code : undefined),
          })
        }
      } else if (isLiveInviteFor(call, currentUserId, Date.now()) && !cancelled) {
        setDeepLinkedCall(incoming)
      }
    }
    void consumeUrlIntent().catch(() => {
      // The call lookup failed; the strip already happened and nothing rings.
    })
    return () => {
      cancelled = true
    }
    // `callIntent.serial` re-runs this for a second link to the same call.
  }, [acceptCallId, apiClient, callIntent.serial, channelId, content, currentUserId, incomingCallId])

  return (
    <>
      {children}
      <IncomingCallDialog
        call={displayedCall}
        onAccept={acceptCall}
        onClose={closeDialog}
        onDecline={declineCall}
        onJoin={joinExternally}
        pending={pending}
        presentation={presentation}
      />
    </>
  )
}
