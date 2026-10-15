import { parseChannelId, parseUserId, type CallIncomingEvent } from '@nessie/schemas'
import type { ApiClient } from '@nessie/client-core'
import type { CallRecord } from '../../lib/api-client'
import {
  admitIncomingCall, initialIncomingCallState, reduceIncomingCallEvent, type IncomingCallState,
} from './incoming-call-reducer'

/** Reconstruct display only from the current, viewer-admitted call read. */
export const asIncomingCall = (call: CallRecord): CallIncomingEvent | null => {
  if (!call.meetingUri || !call.ringExpiresAt) return null
  return { callId: call.id, channelId: parseChannelId(call.channelId), channelName: call.channelName,
    caller: { id: parseUserId(call.startedById), displayName: call.startedByDisplayName, avatarUrl: null },
    expiresAt: call.ringExpiresAt, meetingUri: call.meetingUri, revision: call.revision }
}

export const isLiveInviteFor = (call: CallRecord, userId: string, now: number): boolean =>
  (call.status === 'ringing' || call.status === 'active')
  && Boolean(call.ringExpiresAt && Date.parse(call.ringExpiresAt) > now)
  && call.invites.some((invite) => invite.userId === userId && invite.state === 'ringing')

export const readIncomingCall = async (
  api: Pick<ApiClient, 'get'>, incoming: CallIncomingEvent, userId: string, now: () => number = Date.now,
): Promise<CallIncomingEvent | null> => {
  try {
    const call = await api.get<CallRecord | null>(`/api/channels/${incoming.channelId}/call`)
    return call && call.id === incoming.callId && call.channelId === incoming.channelId
      && call.revision >= incoming.revision && isLiveInviteFor(call, userId, now()) ? asIncomingCall(call) : null
  } catch {
    // A future event or reconnect can retry; copied event identity is never a fallback.
    return null
  }
}

export const incomingCallScope = (generation: string, userId: string | null, sessionId?: string): string =>
  JSON.stringify([generation, userId, sessionId])

export type ScopedIncomingCalls = {
  scope: string; events: IncomingCallState; verificationAttempts: Map<string, number>
}
export const initialScopedIncomingCalls = (scope: string): ScopedIncomingCalls =>
  ({ scope, events: initialIncomingCallState(), verificationAttempts: new Map() })
export type IncomingCallAction = { scope: string } & (
  | { type: 'reset' }
  | { type: 'event'; value: Parameters<typeof reduceIncomingCallEvent>[1] }
  | { type: 'verify'; callId: string; eventId: string }
  | { type: 'verify-intent'; callId: string }
  | { type: 'admitted'; call: CallIncomingEvent; expectedRevision: number; expectedEventId: string;
    expectedAttempt: number; now: number }
)
export const reduceScopedIncomingCalls = (
  state: ScopedIncomingCalls, action: IncomingCallAction,
): ScopedIncomingCalls => {
  if (action.type === 'reset') return initialScopedIncomingCalls(action.scope)
  if (action.scope !== state.scope) return state
  if (action.type === 'verify' || action.type === 'verify-intent') {
    if (action.type === 'verify' && state.events.incomingEventIds.get(action.callId) !== action.eventId) return state
    const admittedCalls = new Map(state.events.admittedCalls)
    admittedCalls.delete(action.callId)
    const verificationAttempts = new Map(state.verificationAttempts)
    verificationAttempts.set(action.callId, (verificationAttempts.get(action.callId) ?? 0) + 1)
    return { ...state, events: { ...state.events, admittedCalls }, verificationAttempts }
  }
  if (action.type === 'admitted'
    && (state.verificationAttempts.get(action.call.callId) ?? 0) !== action.expectedAttempt) return state
  const events = action.type === 'event' ? reduceIncomingCallEvent(state.events, action.value)
    : admitIncomingCall(state.events, action.call, action.expectedRevision, action.expectedEventId, action.now)
  return events === state.events ? state : { ...state, events }
}

export const isCurrentCallVerification = (
  state: ScopedIncomingCalls, scope: string, callId: string, expectedAttempt: number,
): boolean => state.scope === scope && (state.verificationAttempts.get(callId) ?? 0) === expectedAttempt

/** An intent read cannot outlive a terminal event or a newer verification, even for the same SSE ID. */
export const mayPresentCall = (
  state: ScopedIncomingCalls, scope: string, call: CallIncomingEvent, expectedAttempt: number,
): boolean => isCurrentCallVerification(state, scope, call.callId, expectedAttempt)
  && !state.events.tombstones.has(call.callId)
