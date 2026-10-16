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
import { readInvitedIncomingCall } from '../facades/calls/incoming-call-reader'
import { liveIncomingCalls } from '../facades/calls/incoming-call-reducer'
import { useIncomingCallRecovery } from '../facades/calls/useIncomingCallRecovery'
import { createCallPresentationReceipts,
  type CallPresentationReceipt } from '../facades/calls/call-presentation-receipts'
import type { CallRecord } from '../lib/api-client'
import { parseChannelIdFromPath } from '../lib/channel-route'
import { isCurrentTeamContent } from '../lib/team-content-context'
import { isDesktopApp } from '../lib/desktop'
import { haptic, stopHaptic } from '../lib/haptics'
import { isReactNativeWebView } from '../lib/native-shell'
import { openExternalUrl } from '../lib/open-external-url'
import { useApiClient } from './ApiClientProvider'
import { useAuthSession } from './AuthSessionProvider'
import { useFocusMode } from './FocusModeProvider'
import { useTeamContentContext } from './useTeamContentContext'

type PresentedCall = {
  call: CallIncomingEvent
  presentation: IncomingCallPresentation
  receipt: CallPresentationReceipt
  scope: string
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
  const currentUserId = me?.user.id ?? null
  const content = useTeamContentContext()
  const receipts = useRef(createCallPresentationReceipts()).current
  const [presentedCall, setPresentedCall] = useState<PresentedCall | null>(null)
  const presentedRef = useRef(presentedCall)
  const [pendingCallId, setPendingCallId] = useState<string | null>(null)
  const pendingReceipt = useRef<CallPresentationReceipt | null>(null)
  const pending = pendingCallId !== null
  const scope = `${content.generation}:${currentUserId ?? ''}`
  const replacePresentation = useCallback((next: PresentedCall | null) => {
    const previous = presentedRef.current
    if (previous?.receipt.isCurrent() && previous.call.callId !== next?.call.callId) {
      receipts.retire(previous.call.callId)
      setPendingCallId((id) => id === previous.call.callId ? null : id)
    }
    if (presentedRef.current?.receipt !== next?.receipt) presentedRef.current?.receipt.release()
    presentedRef.current = next
    setPresentedCall(next)
  }, [receipts])
  const retireCall = useCallback((callId: string, throughVersion?: number) => {
    receipts.retire(callId, throughVersion)
    if (presentedRef.current?.call.callId === callId && !presentedRef.current.receipt.isCurrent()) {
      replacePresentation(null)
    }
    if (pendingReceipt.current?.callId === callId && !pendingReceipt.current.isCurrent()) setPendingCallId(null)
  }, [receipts, replacePresentation])
  const { state, verifiedCallIds, retirement } = useIncomingCallRecovery(currentUserId, Boolean(token), {
    current: () => isCurrentTeamContent(content) && presentedRef.current?.scope === scope
      && presentedRef.current.receipt.isCurrent() ? presentedRef.current.call : null,
    apply: ({ reference, call, receiptVersion }) => {
      const current = presentedRef.current
      if (!current || current.call !== reference || !current.receipt.isCurrent()) return
      if (!call) retireCall(reference.callId, receiptVersion)
      else if (call.revision >= reference.revision) replacePresentation({ ...current, call })
    },
    retire: retireCall,
    version: receipts.version,
    retireAll: () => {
      receipts.retire(); replacePresentation(null); pendingReceipt.current = null; setPendingCallId(null)
    },
  })
  const presentationIdentity = `${content.generation}:${currentUserId ?? ''}:${retirement}`
  const presentationScope = useRef(presentationIdentity)
  const [now, setNow] = useState(Date.now())
  const [dismissedCallIds, setDismissedCallIds] = useState<Set<string>>(() => new Set())

  useEffect(() => {
    const interval = window.setInterval(() => setNow(Date.now()), 1_000)
    return () => window.clearInterval(interval)
  }, [])

  useEffect(() => {
    presentationScope.current = presentationIdentity
    receipts.retire()
    presentedRef.current = null
    setPresentedCall(null)
    setDismissedCallIds(new Set())
    setPendingCallId(null)
    pendingReceipt.current = null
    return () => { receipts.retire() }
  }, [presentationIdentity, receipts])

  const incomingCalls = liveIncomingCalls(state, now).filter((call) => verifiedCallIds.has(call.callId))
  const currentIncomingCall = incomingCalls.find((call) => !dismissedCallIds.has(call.callId)) ?? null
  const activePresentation = presentedCall?.scope === scope && presentedCall.receipt.isCurrent() ? presentedCall : null
  const displayedCall = currentUserId && content.key !== null && isCurrentTeamContent(content)
    && presentationScope.current === presentationIdentity
    ? activePresentation?.call ?? currentIncomingCall : null
  const presentation: IncomingCallPresentation = activePresentation?.presentation ?? 'ringing'
  const displayedRef = useRef(displayedCall)
  displayedRef.current = displayedCall
  const quietHours = me?.user.preferences?.pushQuietHours
  const attentionMuted = focusModeEnabled
    || Boolean(quietHours && isWithinCallQuietHours(quietHours, new Date(now)))
  const ringtoneEnabled = Boolean(
    displayedCall
    && presentation === 'ringing'
    && (verifiedCallIds.has(displayedCall.callId) || displayedCall === presentedCall?.call)
    && !attentionMuted,
  )
  useRingtone(ringtoneEnabled)

  const closeDialog = () => {
    if (displayedCall) {
      setDismissedCallIds((current) => new Set([...current, displayedCall.callId]))
      retireCall(displayedCall.callId)
    }
    replacePresentation(null)
  }

  const acceptCall = () => {
    if (!displayedCall || pending) return
    const target = displayedCall
    const receipt = receipts.capture(target.callId)
    pendingReceipt.current = receipt
    const isCurrent = () => receipt.isCurrent() && isCurrentTeamContent(content)
      && pendingReceipt.current === receipt
      && presentationScope.current === presentationIdentity
      && (!displayedRef.current || displayedRef.current.callId === target.callId)
    const present = (presentation: IncomingCallPresentation) => {
      if (isCurrent()) replacePresentation({ call: target, presentation, scope,
        receipt: receipts.capture(target.callId) })
    }
    if (isDesktopApp() || isReactNativeWebView()) {
      void openExternalUrl(target.meetingUri)
    }
    setPendingCallId(target.callId)
    void apiClient.post<CallAcceptResponse>(`/api/calls/${target.callId}/accept`, {}).then(
      (result) => present(mapAcceptResponse(result.code)),
      (error: unknown) => {
        if (isCurrent() && error instanceof ApiClientError && [401, 403, 404].includes(error.status)) {
          retireCall(target.callId)
        } else present(mapAcceptResponse(error instanceof ApiClientError ? error.code : undefined))
      },
    ).finally(() => {
      // Completion retires its own pending operation even if B replaced A's
      // dialog. Presentation authority must not strand the independent action.
      if (pendingReceipt.current === receipt) { pendingReceipt.current = null; setPendingCallId(null) }
      receipt.release()
    })
  }

  const declineCall = () => {
    if (!displayedCall || pending) return
    const target = displayedCall
    const receipt = receipts.capture(target.callId)
    pendingReceipt.current = receipt
    const isCurrent = () => receipt.isCurrent() && isCurrentTeamContent(content)
      && pendingReceipt.current === receipt
      && presentationScope.current === presentationIdentity
      && (!displayedRef.current || displayedRef.current.callId === target.callId)
    setPendingCallId(target.callId)
    void apiClient.post<CallRecord>(`/api/calls/${target.callId}/decline`, {}).then(
      () => { if (isCurrent()) closeDialog() },
      (error: unknown) => {
        if (isCurrent() && error instanceof ApiClientError && [401, 403, 404].includes(error.status)) {
          retireCall(target.callId)
        } else if (isCurrent()) replacePresentation({
          call: target,
          presentation: mapAcceptResponse(error instanceof ApiClientError ? error.code : undefined),
          scope, receipt: receipts.capture(target.callId),
        })
      },
    ).finally(() => {
      if (pendingReceipt.current === receipt) { pendingReceipt.current = null; setPendingCallId(null) }
      receipt.release()
    })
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

    const controller = new AbortController()
    const receipt = receipts.capture(requestedCallId)
    const abort = () => controller.abort()
    content.signal.addEventListener('abort', abort, { once: true })
    const isCurrent = () => receipt.isCurrent() && !controller.signal.aborted && isCurrentTeamContent(content)
    const present = (call: CallIncomingEvent, presentation: IncomingCallPresentation) => {
      if (isCurrent()) replacePresentation({ call, presentation, scope,
        receipt: receipts.capture(call.callId) })
    }
    const consumeUrlIntent = async () => {
      if (!isCurrent()) return
      const incoming = await readInvitedIncomingCall({ api: apiClient, userId: currentUserId,
        callId: requestedCallId, channelId, allowAccepted: Boolean(acceptCallId) }, controller.signal)
      if (!isCurrent() || !incoming) return
      if (acceptCallId) {
        try {
          const result = await apiClient.post<CallAcceptResponse>(`/api/calls/${incoming.callId}/accept`, {})
          present(incoming, mapAcceptResponse(result.code))
        } catch (error) {
          if (isCurrent() && error instanceof ApiClientError && [401, 403, 404].includes(error.status)) {
            retireCall(incoming.callId)
          } else present(incoming, mapAcceptResponse(error instanceof ApiClientError ? error.code : undefined))
        }
      } else if (isCurrent()) {
        present(incoming, 'ringing')
      }
    }
    void consumeUrlIntent().catch(() => {
      // The call lookup failed; the strip already happened and nothing rings.
    })
    return () => {
      content.signal.removeEventListener('abort', abort)
      controller.abort()
      receipt.release()
    }
    // `callIntent.serial` re-runs this for a second link to the same call.
  }, [acceptCallId, apiClient, callIntent.serial, channelId, content, currentUserId, incomingCallId,
    receipts, replacePresentation, retireCall, scope])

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
