import { useCallback, useEffect, useRef, useState } from 'react'
import type { CallIncomingEvent } from '@nessie/schemas'
import { useApiClient } from '../../providers/ApiClientProvider'
import { useTeamContentContext } from '../../providers/useTeamContentContext'
import { isCurrentTeamContent } from '../../lib/team-content-context'
import type { SseFrame } from '../../lib/sse'
import { useEventStream } from '../realtime/event-stream'
import type { EventStreamConnection } from '../realtime/event-stream-fanout'
import { isRealtimeGapFrame } from '../realtime/realtime-gap'
import { createIncomingCallRecovery } from './incoming-call-recovery'
import { createIncomingCallReader, type CallPresentationCheck } from './incoming-call-reader'
import { initialIncomingCallState, reconcileIncomingCallSnapshot,
  reduceIncomingCallEvent } from './incoming-call-reducer'
import { parseIncomingCallEvent, resolveRingIntent } from './incoming-call-stream'

/** The shell's single calls reader and reducer. A notification alone never reveals a dialog. */
export const useIncomingCallRecovery = (userId: string | null, enabled: boolean, presentation?: {
  current: () => CallIncomingEvent | null
  apply: (check: CallPresentationCheck) => void
  retire: (callId: string, throughVersion?: number) => void
  retireAll: () => void
  version: () => number
}) => {
  const presentationRef = useRef(presentation)
  presentationRef.current = presentation
  const apiClient = useApiClient()
  const context = useTeamContentContext()
  const stateRef = useRef(initialIncomingCallState())
  const [state, setState] = useState(stateRef.current)
  const verifiedRef = useRef(new Map<string, CallIncomingEvent>())
  const [verifiedCalls, setVerifiedCalls] = useState(verifiedRef.current)
  const [retirement, setRetirement] = useState(0)
  const scopeRef = useRef<string | null>(null)
  const recoveryRef = useRef<ReturnType<typeof createIncomingCallRecovery> | null>(null)
  const scope = userId && context.key ? `${context.generation}:${userId}` : null

  useEffect(() => {
    stateRef.current = initialIncomingCallState()
    verifiedRef.current = new Map()
    scopeRef.current = scope
    setState(stateRef.current)
    setVerifiedCalls(verifiedRef.current)
    if (!enabled || !userId || !scope) return
    const clear = () => {
      stateRef.current = initialIncomingCallState()
      verifiedRef.current = new Map()
      setState(stateRef.current)
      setVerifiedCalls(verifiedRef.current)
    }
    const recovery = createIncomingCallRecovery({
      isCurrent: () => isCurrentTeamContent(context) && scopeRef.current === scope,
      version: () => stateRef.current.version,
      load: createIncomingCallReader({ api: apiClient, userId,
        announcements: () => [...stateRef.current.calls.values()],
        presented: () => presentationRef.current?.current() ?? null,
        presentationVersion: () => presentationRef.current?.version() ?? 0 }),
      retire: () => { presentationRef.current?.retireAll(); clear(); setRetirement((value) => value + 1) },
      apply: (read, startedVersion) => {
        const { calls, checkedCallIds, refusedCallIds, presentation: checkedPresentation, receiptVersion } = read
        const untouched = (id: string) => (stateRef.current.touches.get(id) ?? 0) <= startedVersion
        const refused = [...refusedCallIds ?? []].filter(untouched)
        const applyPresentation = checkedPresentation && untouched(checkedPresentation.reference.callId)
        stateRef.current = reconcileIncomingCallSnapshot(stateRef.current, {
          calls, checkedCallIds, startedVersion, currentUserId: userId, now: Date.now(),
        })
        const verified = new Map([...verifiedRef.current].filter(([id, proof]) => {
          const current = stateRef.current.calls.get(id)
          return current && current.revision <= proof.revision
        }))
        for (const call of calls) {
          const current = stateRef.current.calls.get(call.callId)
          if (current && current.revision <= call.revision) verified.set(call.callId, call)
        }
        verifiedRef.current = verified
        setState(stateRef.current)
        setVerifiedCalls(verified)
        // Resource denial is exact-call scoped. An unrelated B remains valid;
        // late A actions are fenced by the presentation owner's receipt.
        for (const id of refused) {
          if (checkedPresentation?.reference.callId !== id || !checkedPresentation.call) {
            presentationRef.current?.retire(id, receiptVersion)
          }
        }
        if (checkedPresentation && applyPresentation) presentationRef.current?.apply(checkedPresentation)
      },
    })
    recoveryRef.current = recovery
    const retire = () => { recovery.dispose(); scopeRef.current = null; clear() }
    context.signal.addEventListener('abort', retire, { once: true })
    return () => {
      context.signal.removeEventListener('abort', retire)
      recovery.dispose()
      if (recoveryRef.current === recovery) recoveryRef.current = null
    }
  }, [apiClient, context, enabled, scope, userId])

  const onConnected = useCallback((connection: EventStreamConnection) => {
    recoveryRef.current?.connected(connection)
  }, [])
  const onFrame = useCallback((frame: SseFrame, connection: EventStreamConnection): void => {
    const recovery = recoveryRef.current
    if (!userId || !recovery?.isCurrentConnection(connection)) return
    if (isRealtimeGapFrame(frame)) { recovery.recover(connection); return }
    const event = parseIncomingCallEvent(frame)
    if (!event) return
    stateRef.current = reduceIncomingCallEvent(stateRef.current, {
      event, eventId: frame.id, currentUserId: userId, now: Date.now(),
    })
    setState(stateRef.current)
    if (event.event === 'call.incoming'
      && resolveRingIntent({ call: event.data, connection, now: Date.now() }) === 'verify') {
      // The exact current read proves membership and the live invite together;
      // a public-channel visibility lookup alone would not prove membership.
      recovery.recover(connection)
    } else if (stateRef.current.calls.has(event.data.callId)
      || presentationRef.current?.current()?.callId === event.data.callId) {
      recovery.recover(connection)
    }
  }, [userId])
  useEventStream({ enabled: enabled && Boolean(userId), onConnected, onFrame })

  // A new account/team renders no old dialog while the reset effect is pending.
  const presented = new Map([...verifiedCalls].filter(([id, proof]) => {
    const call = state.calls.get(id)
    return call && call.revision <= proof.revision
  }))
  return enabled && scope !== null && scopeRef.current === scope && isCurrentTeamContent(context)
    ? { state: { ...state, calls: presented }, verifiedCallIds: new Set(presented.keys()), retirement }
    : { state: initialIncomingCallState(), verifiedCallIds: new Set<string>(), retirement }
}
