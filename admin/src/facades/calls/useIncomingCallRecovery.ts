import { useCallback, useEffect, useRef, useState } from 'react'
import { CurrentIncomingCallsSchema } from '@nessie/schemas'
import { useApiClient } from '../../providers/ApiClientProvider'
import { useTeamContentContext } from '../../providers/useTeamContentContext'
import { isCurrentTeamContent } from '../../lib/team-content-context'
import type { SseFrame } from '../../lib/sse'
import { useEventStream } from '../realtime/event-stream'
import type { EventStreamConnection } from '../realtime/event-stream-fanout'
import { isRealtimeGapFrame } from '../realtime/realtime-gap'
import { createIncomingCallRecovery } from './incoming-call-recovery'
import { initialIncomingCallState, reconcileIncomingCallSnapshot, reduceIncomingCallEvent } from './incoming-call-reducer'
import { parseIncomingCallEvent, resolveRingIntent } from './incoming-call-stream'

/** The shell's single calls reader and reducer. A notification alone never reveals a dialog. */
export const useIncomingCallRecovery = (userId: string | null, enabled: boolean) => {
  const apiClient = useApiClient()
  const context = useTeamContentContext()
  const stateRef = useRef(initialIncomingCallState())
  const [state, setState] = useState(stateRef.current)
  const verifiedRef = useRef(new Map<string, number>())
  const [verifiedRevisions, setVerifiedRevisions] = useState(verifiedRef.current)
  const scopeRef = useRef<string | null>(null)
  const recoveryRef = useRef<ReturnType<typeof createIncomingCallRecovery> | null>(null)
  const scope = userId && context.key ? `${context.generation}:${userId}` : null

  useEffect(() => {
    stateRef.current = initialIncomingCallState()
    verifiedRef.current = new Map()
    scopeRef.current = scope
    setState(stateRef.current)
    setVerifiedRevisions(verifiedRef.current)
    if (!enabled || !userId || !scope) return
    const clear = () => {
      stateRef.current = initialIncomingCallState()
      verifiedRef.current = new Map()
      setState(stateRef.current)
      setVerifiedRevisions(verifiedRef.current)
    }
    const recovery = createIncomingCallRecovery({
      isCurrent: () => isCurrentTeamContent(context) && scopeRef.current === scope,
      version: () => stateRef.current.version,
      load: (signal) => apiClient.get('/api/calls/incoming', CurrentIncomingCallsSchema, { signal }),
      retire: clear,
      apply: (calls, startedVersion) => {
        stateRef.current = reconcileIncomingCallSnapshot(stateRef.current, {
          calls, startedVersion, currentUserId: userId, now: Date.now(),
        })
        const verified = new Map([...verifiedRef.current].filter(([id, revision]) => {
          const current = stateRef.current.calls.get(id)
          return current && current.revision <= revision
        }))
        for (const call of calls) {
          const current = stateRef.current.calls.get(call.callId)
          if (current && current.revision <= call.revision) verified.set(call.callId, call.revision)
        }
        verifiedRef.current = verified
        setState(stateRef.current)
        setVerifiedRevisions(verified)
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
    } else if (stateRef.current.calls.has(event.data.callId)) {
      recovery.recover(connection)
    }
  }, [userId])
  useEventStream({ enabled: enabled && Boolean(userId), onConnected, onFrame })

  // A new account/team renders no old dialog while the reset effect is pending.
  return enabled && scope !== null && scopeRef.current === scope && isCurrentTeamContent(context)
    ? { state, verifiedCallIds: new Set([...verifiedRevisions].filter(([id, revision]) => {
      const call = state.calls.get(id)
      return call && call.revision <= revision
    }).map(([id]) => id)) }
    : { state: initialIncomingCallState(), verifiedCallIds: new Set<string>() }
}
