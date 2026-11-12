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
import { IncomingCallDialog, type IncomingCallPresentation } from '../components/shared/IncomingCallDialog'
import { mapAcceptResponse, mapCallFailure, isWithinCallQuietHours } from '../facades/calls/call-presentation'
import {
  initialIncomingCallState,
  liveIncomingCalls,
  reduceIncomingCallEvent,
  type IncomingCallState,
} from '../facades/calls/incoming-call-reducer'
import {
  parseIncomingCallEvent,
} from '../facades/calls/incoming-call-stream'
import { readIncomingCallDetails } from '../facades/calls/incoming-call-details'
import { useEventStream } from '../facades/realtime/event-stream'
import type { CallRecord } from '../lib/api-client'
import { parseChannelIdFromPath } from '../lib/channel-route'
import { isDesktopApp } from '../lib/desktop'
import { haptic, stopHaptic } from '../lib/haptics'
import { isReactNativeWebView } from '../lib/native-shell'
import { openExternalUrl } from '../lib/open-external-url'
import type { SseFrame } from '../lib/sse'
import { useApiClient } from './ApiClientProvider'
import { useAuthSession } from './AuthSessionProvider'
import { useFocusMode } from './FocusModeProvider'
import { useTeamContentContext } from './useTeamContentContext'
import { isCurrentTeamContent, type TeamContentContext } from '../lib/team-content-context'
import { useIncomingCallOperation } from './useIncomingCallOperation'

type ReducerAction =
  | { type: 'event'; content: TeamContentContext; value: Parameters<typeof reduceIncomingCallEvent>[1] }
  | { type: 'reset'; content: TeamContentContext }

type ScopedCall = {
  content: TeamContentContext
  call: CallIncomingEvent
}
type PresentedCall = ScopedCall & {
  presentation: Exclude<IncomingCallPresentation, 'ringing'>
}

type CallAcceptResponse = CallRecord & {
  code?: 'CALL_ALREADY_ACCEPTED'
}

type ScopedCallState = { content: TeamContentContext; calls: IncomingCallState }
const initialReducer = (content: TeamContentContext): ScopedCallState => ({
  content, calls: initialIncomingCallState(),
})

const incomingCallReducer = (state: ScopedCallState, action: ReducerAction): ScopedCallState => {
  if (action.type === 'reset') return initialReducer(action.content)
  const calls = state.content === action.content ? state.calls : initialIncomingCallState()
  return { content: action.content, calls: reduceIncomingCallEvent(calls, action.value) }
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
  const content = useTeamContentContext()
  const { me, token } = useAuthSession()
  const { focusModeEnabled } = useFocusMode()
  const location = useLocation()
  const currentUserId = me?.user.id ?? null
  const [state, dispatch] = useReducer(incomingCallReducer, content, initialReducer)
  const [now, setNow] = useState(Date.now())
  const [deepLinkedCall, setDeepLinkedCall] = useState<ScopedCall | null>(null)
  const [presentedCall, setPresentedCall] = useState<PresentedCall | null>(null)
  const [dismissedCallIds, setDismissedCallIds] = useState<Set<string>>(() => new Set())
  const { begin, cancel, pending } = useIncomingCallOperation()
  const [verifiedSoundCallId, setVerifiedSoundCallId] = useState<string | null>(null)

  useEffect(() => {
    const interval = window.setInterval(() => setNow(Date.now()), 1_000)
    return () => window.clearInterval(interval)
  }, [])

  useEffect(() => {
    dispatch({ type: 'reset', content })
    setDismissedCallIds(new Set())
    setVerifiedSoundCallId(null)
    setDeepLinkedCall(null)
    setPresentedCall(null)
  }, [content, currentUserId])

  const onFrame = useCallback((frame: SseFrame): void => {
    if (!currentUserId || !frame.id || !isCurrentTeamContent(content)) return
    const event = parseIncomingCallEvent(frame)
    if (!event) return
    const eventId = frame.id
    if (event.event !== 'call.incoming') {
      dispatch({ type: 'event', content, value: { currentUserId, event, eventId, now: Date.now() } })
      return
    }
    // Delivery is only a refresh hint. Every ring, including a cold live event,
    // reads through this recipient's original authenticated selected-team session.
    void readIncomingCallDetails(event.data, currentUserId,
      () => apiClient.get<unknown>(`/api/channels/${event.data.channelId}/call`)).then(incoming => {
      if (!isCurrentTeamContent(content) || !incoming) return
      dispatch({ type: 'event', content, value: { currentUserId, eventId, now: Date.now(),
        event: { event: 'call.incoming', data: incoming } } })
      setVerifiedSoundCallId(incoming.callId)
    }).catch(() => {
      // A later event/reconnect retries through the same authorized read.
    })
  }, [apiClient, content, currentUserId])

  useEventStream({ enabled: Boolean(token && currentUserId), onFrame })

  const incomingCalls = state.content === content ? liveIncomingCalls(state.calls, now) : []
  const currentIncomingCall = incomingCalls.find((call) => !dismissedCallIds.has(call.callId)) ?? null
  const presented = presentedCall?.content === content ? presentedCall : null
  const linked = deepLinkedCall?.content === content ? deepLinkedCall.call : null
  const displayedCall = presented?.call ?? linked ?? currentIncomingCall
  const presentation: IncomingCallPresentation = presented?.presentation ?? 'ringing'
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
    cancel()
    if (displayedCall) {
      setDismissedCallIds((current) => new Set([...current, displayedCall.callId]))
    }
    setDeepLinkedCall(null)
    setPresentedCall(null)
    setVerifiedSoundCallId(null)
  }

  const acceptCall = () => {
    if (!displayedCall || pending || !isCurrentTeamContent(content)) return
    const target = displayedCall
    const operation = begin()
    if (isDesktopApp() || isReactNativeWebView()) {
      void openExternalUrl(target.meetingUri)
    }
    void apiClient.post<CallAcceptResponse>(`/api/calls/${target.callId}/accept`, {}).then(
      (result) => {
        if (operation.isCurrent()) setPresentedCall({
          content, call: target, presentation: mapAcceptResponse(result.code),
        })
      },
      (error: unknown) => {
        if (operation.isCurrent()) setPresentedCall({ content, call: target, presentation: mapCallFailure(error) })
      },
    ).finally(operation.finish)
  }

  const declineCall = () => {
    if (!displayedCall || pending || !isCurrentTeamContent(content)) return
    const target = displayedCall
    const operation = begin()
    void apiClient.post<CallRecord>(`/api/calls/${target.callId}/decline`, {}).then(
      () => { if (operation.isCurrent()) closeDialog() },
      (error: unknown) => {
        if (operation.isCurrent()) setPresentedCall({ content, call: target, presentation: mapCallFailure(error) })
      },
    ).finally(operation.finish)
  }

  const joinExternally = () => {
    if (displayedCall && isCurrentTeamContent(content) && (isDesktopApp() || isReactNativeWebView())) {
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
  const consumedCallSerial = useRef(0)
  useEffect(() => {
    const requestedCallId = acceptCallId ?? incomingCallId
    if (!requestedCallId || !channelId || !currentUserId || consumedCallSerial.current === callIntent.serial) return
    // The intent hook retains its captured value after stripping the URL.
    // A token or team change must not replay that old notification as a new action.
    consumedCallSerial.current = callIntent.serial

    const operation = begin(false)
    const consumeUrlIntent = async () => {
      const call = await apiClient.get<CallRecord | null>(`/api/channels/${channelId}/call`)
      if (!operation.isCurrent() || !call || call.id !== requestedCallId) return
      const incoming = asIncomingCall(call)
      if (!incoming) return
      if (acceptCallId) {
        try {
          const result = await apiClient.post<CallAcceptResponse>(`/api/calls/${call.id}/accept`, {})
          if (operation.isCurrent()) setPresentedCall({
            content, call: incoming, presentation: mapAcceptResponse(result.code),
          })
        } catch (error) {
          if (operation.isCurrent()) setPresentedCall({
            content,
            call: incoming,
            presentation: mapCallFailure(error),
          })
        }
      } else if (isLiveInviteFor(call, currentUserId, Date.now()) && operation.isCurrent()) {
        setDeepLinkedCall({ content, call: incoming })
      }
    }
    void consumeUrlIntent().catch(() => {
      // The call lookup failed; the strip already happened and nothing rings.
    })
    // A newer action, dismissal, content retirement or unmount invalidates
    // this operation. Token rotation alone does not cancel an admitted action.
    // `callIntent.serial` re-runs this for a second link to the same call.
  }, [acceptCallId, apiClient, begin, callIntent.serial, channelId, content, currentUserId, incomingCallId])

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
