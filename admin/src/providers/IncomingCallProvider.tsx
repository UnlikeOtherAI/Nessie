import {
  Suspense,
  useCallback,
  useEffect,
  useLayoutEffect,
  useReducer,
  useRef,
  useState,
  type PropsWithChildren,
} from 'react'
import { useLocation } from 'react-router-dom'
import { useConsumedIntents } from '../navigation/intent'
import { parseChannelId, parseUserId, type CallIncomingEvent } from '@nessie/schemas'
import type { IncomingCallPresentation } from '../components/shared/IncomingCallDialog'
import { lazyDoorway } from '../hooks/lazy-doorway'
import { callResponseFailure, mapAcceptResponse, isWithinCallQuietHours } from '../facades/calls/call-presentation'
import {
  hasRingingInvite,
  initialIncomingCallState,
  liveIncomingCalls,
  liveInvitation,
  meetingHasEnded,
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
import { isCurrentTeamContent } from '../lib/team-content-context'

type ReducerAction =
  | { type: 'event'; value: Parameters<typeof reduceIncomingCallEvent>[1] }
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

const IncomingCallDialog = lazyDoorway(() =>
  import('../components/shared/IncomingCallDialog').then((module) => module.IncomingCallDialog))

const CALL_INTENTS = ['incomingCall', 'acceptCall'] as const

/**
 * Rings the phone off the one shared `/api/v1/messaging/events/stream` connection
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
  const [state, dispatch] = useReducer(incomingCallReducer, undefined, initialReducer)
  const [now, setNow] = useState(Date.now())
  const [deepLinkedCall, setDeepLinkedCall] = useState<CallIncomingEvent | null>(null)
  const [presentedCall, setPresentedCall] = useState<PresentedCall | null>(null)
  const [dismissedCallIds, setDismissedCallIds] = useState<Set<string>>(() => new Set())
  const [pending, setPending] = useState(false)
  const answering = useRef<{ callId: string } | null>(null)

  const incomingCalls = liveIncomingCalls(state, now)
  const linked = liveInvitation(state, deepLinkedCall, now)
  const retrying = presentedCall?.presentation === 'retry' || presentedCall?.presentation === 'retryDecline'
  const ended = presentedCall && meetingHasEnded(state, presentedCall.call)
  const result = ended || (retrying && !liveInvitation(state, presentedCall.call, now)) ? null : presentedCall
  const hasTrackedCalls = incomingCalls.length > 0 || linked !== null || (retrying && result !== null)

  useEffect(() => {
    if (!hasTrackedCalls) return undefined
    setNow(Date.now())
    const interval = window.setInterval(() => setNow(Date.now()), 1_000)
    return () => window.clearInterval(interval)
  }, [hasTrackedCalls])

  useEffect(() => {
    dispatch({ type: 'reset' })
    setPending(false)
    setDismissedCallIds(new Set())
    answering.current = null
    setDeepLinkedCall(null)
    setPresentedCall(null)
  }, [content, currentUserId])

  const onFrame = useCallback((frame: SseFrame): void => {
    if (!currentUserId || !frame.id) return
    const event = parseIncomingCallEvent(frame)
    if (!event) return
    const eventId = frame.id
    if (event.event !== 'call.incoming') {
      dispatch({ type: 'event', value: { currentUserId, event, eventId, now: Date.now() } })
      return
    }
    // Delivery is only a refresh hint. Every ring, including a cold live event,
    // reads through this recipient's original authenticated selected-team session.
    void readIncomingCallDetails(event.data, currentUserId,
      () => apiClient.get<unknown>(`/api/v1/messaging/channels/${event.data.channelId}/call`)).then(incoming => {
      if (!isCurrentTeamContent(content) || !incoming) return
      dispatch({ type: 'event', value: { currentUserId, eventId, now: Date.now(),
        event: { event: 'call.incoming', data: incoming } } })
    }).catch(() => {
      // A later event/reconnect retries through the same authorized read.
    })
  }, [apiClient, content, currentUserId])

  useEventStream({ enabled: Boolean(token && currentUserId), onFrame })

  const currentIncomingCall = incomingCalls.find((call) => !dismissedCallIds.has(call.callId)) ?? null
  const displayedCall = result?.call ?? linked ?? currentIncomingCall
  const displayedId = displayedCall?.callId
  useLayoutEffect(() => {
    // A terminal frame can advance the queue before the HTTP answer arrives.
    if (!displayedId || !answering.current || answering.current.callId === displayedId) return
    answering.current = null
    setPending(false)
  }, [displayedId])
  const presentation: IncomingCallPresentation = result?.presentation ?? 'ringing'
  const quietHours = me?.user.preferences?.pushQuietHours
  const attentionMuted = focusModeEnabled
    || Boolean(quietHours && isWithinCallQuietHours(quietHours, new Date(now)))
  const ringtoneEnabled = Boolean(
    displayedCall
    && presentation === 'ringing'
    && !pending
    && hasRingingInvite(incomingCalls, displayedCall)
    && !attentionMuted,
  )
  useRingtone(ringtoneEnabled)

  const closeDialog = () => {
    if (displayedCall) {
      setDismissedCallIds((current) => new Set([...current, displayedCall.callId]))
    }
    setDeepLinkedCall(current => current?.callId === displayedCall?.callId ? null : current)
    setPresentedCall(current => current?.call.callId === displayedCall?.callId ? null : current)
  }

  const answer = async (action: 'accept' | 'decline') => {
    if (!displayedCall || answering.current) return
    const target = displayedCall
    const request = { callId: target.callId }
    answering.current = request
    if (action === 'accept' && presentation === 'ringing' && (isDesktopApp() || isReactNativeWebView())) {
      void openExternalUrl(target.meetingUri)
    }
    setPending(true)
    try {
      const response = await apiClient.post<CallAcceptResponse>(`/api/v1/messaging/calls/${target.callId}/${action}`, {})
      if (!isCurrentTeamContent(content) || answering.current !== request) return
      if (action === 'decline') closeDialog()
      else setPresentedCall({ call: target, presentation: mapAcceptResponse(response.code) })
    } catch (error) {
      if (isCurrentTeamContent(content) && answering.current === request) {
        setPresentedCall({ call: target, presentation: callResponseFailure(error, action) })
      }
    } finally {
      if (answering.current === request) {
        answering.current = null
        setPending(false)
      }
    }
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
    enabled: channelId !== undefined && currentUserId !== null,
  })
  const { acceptCall: acceptCallId, incomingCall: incomingCallId } = callIntent.values
  useEffect(() => {
    const requestedCallId = acceptCallId ?? incomingCallId
    if (!requestedCallId || !channelId || !currentUserId) return

    let cancelled = false
    const consumeUrlIntent = async () => {
      const call = await apiClient.get<CallRecord | null>(`/api/v1/messaging/channels/${channelId}/call`)
      if (cancelled || !call || call.id !== requestedCallId) return
      const incoming = asIncomingCall(call)
      if (!incoming) return
      if (acceptCallId) {
        try {
          const result = await apiClient.post<CallAcceptResponse>(`/api/v1/messaging/calls/${call.id}/accept`, {})
          if (!cancelled) setPresentedCall({ call: incoming, presentation: mapAcceptResponse(result.code) })
        } catch (error) {
          if (!cancelled) setPresentedCall({
            call: incoming,
            presentation: callResponseFailure(error, 'accept'),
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
  }, [acceptCallId, apiClient, callIntent.serial, channelId, currentUserId, incomingCallId])

  return (
    <>
      {children}
      {displayedCall ? (
        <Suspense fallback={null}>
          <IncomingCallDialog
            call={displayedCall}
            onAccept={() => void answer('accept')}
            onClose={closeDialog}
            onDecline={() => void answer('decline')}
            onJoin={joinExternally}
            pending={pending}
            presentation={presentation}
          />
        </Suspense>
      ) : null}
    </>
  )
}
