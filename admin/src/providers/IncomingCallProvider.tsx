import {
  useCallback,
  useEffect,
  useRef,
  useState,
  type PropsWithChildren,
} from 'react'
import { useLocation } from 'react-router-dom'
import { useConsumedIntents } from '../navigation/intent'
import type { CallIncomingEvent } from '@nessie/schemas'
import { ApiClientError } from '@nessie/client-core'
import { IncomingCallDialog, type IncomingCallPresentation } from '../components/shared/IncomingCallDialog'
import { mapAcceptResponse, isWithinCallQuietHours } from '../facades/calls/call-presentation'
import {
  liveIncomingCalls,
} from '../facades/calls/incoming-call-reducer'
import {
  asIncomingCall, incomingCallScope, initialScopedIncomingCalls,
  isCurrentCallVerification, isLiveInviteFor, mayPresentCall,
  readIncomingCall, reduceScopedIncomingCalls,
  type IncomingCallAction,
} from '../facades/calls/incoming-call-admission'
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
import { useApiClient } from './ApiClientProvider'
import { useAuthSession } from './AuthSessionProvider'
import { useFocusMode } from './FocusModeProvider'
import { useTeamContentContext } from './useTeamContentContext'
import { isCurrentTeamContent } from '../lib/team-content-context'

type PresentedCall = {
  scope: string
  call: CallIncomingEvent
  presentation: Exclude<IncomingCallPresentation, 'ringing'>
}

type CallAcceptResponse = CallRecord & {
  code?: 'CALL_ALREADY_ACCEPTED'
}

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
  const context = useTeamContentContext()
  const currentUserId = me?.user.id ?? null
  const scope = incomingCallScope(context.generation, currentUserId, me?.session?.sessionId)
  const scopeRef = useRef(scope)
  scopeRef.current = scope
  const requiresAdmission = me?.auth?.providerType === 'uoa'
  const [state, setState] = useState(() => initialScopedIncomingCalls(scope))
  const stateRef = useRef(state)
  // Apply the one reducer synchronously so a terminal frame fences a promise
  // completion even before React paints the queued state.
  const dispatch = useCallback((action: IncomingCallAction) => {
    const next = reduceScopedIncomingCalls(stateRef.current, action)
    stateRef.current = next
    setState(next)
  }, [])
  const scopeIsCurrent = useCallback(() => scopeRef.current === scope
    && isCurrentTeamContent(context), [context, scope])
  const [now, setNow] = useState(Date.now())
  const [deepLinkedCall, setDeepLinkedCall] = useState<{
    scope: string; call: CallIncomingEvent; attempt: number
  } | null>(null)
  const [presentedCall, setPresentedCall] = useState<PresentedCall | null>(null)
  const [dismissedCallIds, setDismissedCallIds] = useState<Set<string>>(() => new Set())
  const [pending, setPending] = useState(false)
  const [verifiedSoundCallId, setVerifiedSoundCallId] = useState<string | null>(null)

  useEffect(() => {
    const interval = window.setInterval(() => setNow(Date.now()), 1_000)
    return () => window.clearInterval(interval)
  }, [])

  useEffect(() => {
    dispatch({ type: 'reset', scope })
    setDeepLinkedCall(null)
    setPresentedCall(null)
    setDismissedCallIds(new Set())
    setVerifiedSoundCallId(null)
    setPending(false)
  }, [dispatch, scope])

  const verifyLiveRing = useCallback(async (
    incoming: CallIncomingEvent, eventId: string, expectedAttempt: number,
  ): Promise<void> => {
    if (!currentUserId) return
    const admitted = await readIncomingCall(apiClient, incoming, currentUserId)
    if (!scopeIsCurrent() || !admitted) return
    dispatch({ type: 'admitted', scope, call: admitted, expectedRevision: incoming.revision,
      expectedEventId: eventId, expectedAttempt, now: Date.now() })
    if (stateRef.current.events.admittedCalls.get(incoming.callId) === admitted) {
      setVerifiedSoundCallId(incoming.callId)
    }
  }, [apiClient, currentUserId, dispatch, scope, scopeIsCurrent])

  const onFrame = useCallback((frame: SseFrame, connection: EventStreamConnection): void => {
    if (!currentUserId || !frame.id || !scopeIsCurrent()) return
    const event = parseIncomingCallEvent(frame)
    if (!event) return
    const receivedAt = Date.now()
    dispatch({
      type: 'event',
      scope,
      value: { currentUserId, event, eventId: frame.id, now: receivedAt },
    })
    if (event.event !== 'call.incoming') return
    const intent = resolveRingIntent({ call: event.data, connection, now: receivedAt })
    if (intent === 'verify' || (requiresAdmission && intent === 'ring')) {
      dispatch({ type: 'verify', scope, callId: event.data.callId, eventId: frame.id })
      if (requiresAdmission) {
        setDeepLinkedCall((held) => held?.scope === scope && held.call.callId === event.data.callId ? null : held)
      }
      void verifyLiveRing(event.data, frame.id, stateRef.current.verificationAttempts.get(event.data.callId) ?? 0)
    } else if (intent === 'ring') {
      setVerifiedSoundCallId(event.data.callId)
    }
  }, [currentUserId, dispatch, requiresAdmission, scope, scopeIsCurrent, verifyLiveRing])

  useEventStream({ enabled: Boolean(token && currentUserId), onFrame })

  const incomingCalls = state.scope !== scope ? [] : liveIncomingCalls(state.events, now)
    .flatMap((call) => {
      const admitted = requiresAdmission ? state.events.admittedCalls.get(call.callId) : call
      return admitted && Date.parse(admitted.expiresAt) > now ? [admitted] : []
    })
  const currentIncomingCall = incomingCalls.find((call) => !dismissedCallIds.has(call.callId)) ?? null
  const shownPresentation = presentedCall?.scope === scope ? presentedCall : null
  const shownDeepLink = deepLinkedCall?.scope === scope
    && (!requiresAdmission || (Date.parse(deepLinkedCall.call.expiresAt) > now
      && mayPresentCall(state, scope, deepLinkedCall.call, deepLinkedCall.attempt)))
    ? deepLinkedCall.call : null
  const displayedCall = shownPresentation?.call ?? shownDeepLink ?? currentIncomingCall
  const presentation: IncomingCallPresentation = shownPresentation?.presentation ?? 'ringing'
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
      (result) => { if (scopeIsCurrent()) setPresentedCall({ scope, call: target,
        presentation: mapAcceptResponse(result.code) }) },
      (error: unknown) => { if (scopeIsCurrent()) setPresentedCall({
        scope, call: target,
        presentation: mapAcceptResponse(error instanceof ApiClientError ? error.code : undefined),
      }) },
    ).finally(() => { if (scopeIsCurrent()) setPending(false) })
  }

  const declineCall = () => {
    if (!displayedCall || pending) return
    const target = displayedCall
    setPending(true)
    void apiClient.post<CallRecord>(`/api/calls/${target.callId}/decline`, {}).then(
      () => { if (scopeIsCurrent()) closeDialog() },
      (error: unknown) => { if (scopeIsCurrent()) setPresentedCall({
        scope, call: target,
        presentation: mapAcceptResponse(error instanceof ApiClientError ? error.code : undefined),
      }) },
    ).finally(() => { if (scopeIsCurrent()) setPending(false) })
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
    if (!requestedCallId || !channelId || !currentUserId) return

    let cancelled = false
    if (requiresAdmission) {
      dispatch({ type: 'verify-intent', scope, callId: requestedCallId })
      setDeepLinkedCall(null)
      setPresentedCall(null)
    }
    const requestedEventId = stateRef.current.events.incomingEventIds.get(requestedCallId)
    const expectedAttempt = stateRef.current.verificationAttempts.get(requestedCallId) ?? 0
    const verificationIsCurrent = () => !requiresAdmission
      || isCurrentCallVerification(stateRef.current, scope, requestedCallId, expectedAttempt)
    const consumeUrlIntent = async () => {
      const call = await apiClient.get<CallRecord | null>(`/api/channels/${channelId}/call`)
      if (cancelled || !scopeIsCurrent() || !call || call.id !== requestedCallId || call.channelId !== channelId) return
      const incoming = asIncomingCall(call)
      if (!incoming || (requiresAdmission && (!mayPresentCall(stateRef.current, scope, incoming, expectedAttempt)
        || stateRef.current.events.incomingEventIds.get(requestedCallId) !== requestedEventId))) return
      if (acceptCallId) {
        try {
          const result = await apiClient.post<CallAcceptResponse>(`/api/calls/${call.id}/accept`, {})
          if (!cancelled && scopeIsCurrent() && verificationIsCurrent()) setPresentedCall({ scope, call: incoming,
            presentation: mapAcceptResponse(result.code) })
        } catch (error) {
          if (!cancelled && scopeIsCurrent() && verificationIsCurrent()) setPresentedCall({
            scope, call: incoming,
            presentation: mapAcceptResponse(error instanceof ApiClientError ? error.code : undefined),
          })
        }
      } else if (isLiveInviteFor(call, currentUserId, Date.now()) && !cancelled) {
        setDeepLinkedCall({ scope, call: incoming, attempt: expectedAttempt })
      }
    }
    void consumeUrlIntent().catch(() => {
      // The call lookup failed; the strip already happened and nothing rings.
    })
    return () => {
      cancelled = true
    }
    // `callIntent.serial` re-runs this for a second link to the same call.
  }, [acceptCallId, apiClient, callIntent.serial, channelId, currentUserId, dispatch, incomingCallId,
    requiresAdmission, scope, scopeIsCurrent])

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
