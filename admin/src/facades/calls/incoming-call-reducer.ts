import type {
  CallIncomingEvent,
  CallInviteUpdatedEvent,
  CallUpdatedEvent,
} from '@nessie/schemas'

export type IncomingCallEvent =
  | { data: CallIncomingEvent; event: 'call.incoming' }
  | { data: CallInviteUpdatedEvent; event: 'call.invite.updated' }
  | { data: CallUpdatedEvent; event: 'call.updated' }

export type IncomingCallState = {
  admittedCalls: Map<string, CallIncomingEvent>
  incomingEventIds: Map<string, string>
  calls: Map<string, CallIncomingEvent>
  lastEventId: bigint | null
  tombstones: Map<string, number>
}

export const initialIncomingCallState = (): IncomingCallState => ({
  admittedCalls: new Map(),
  incomingEventIds: new Map(),
  calls: new Map(),
  lastEventId: null,
  tombstones: new Map(),
})

const terminalInviteStates = new Set<CallInviteUpdatedEvent['state']>([
  'accepted',
  'cancelled',
  'declined',
  'missed',
])

const terminalCallStates = new Set<CallUpdatedEvent['status']>([
  'cancelled',
  'declined',
  'ended',
  'missed',
])

const parseEventId = (eventId: string): bigint | null => {
  try {
    return BigInt(eventId)
  } catch {
    return null
  }
}

const isNewer = (current: number | undefined, revision: number): boolean =>
  current === undefined || revision >= current

/**
 * Applies persisted user-call events monotonically. A terminal revision is a
 * tombstone: replayed rings at that revision or older can never revive it.
 */
export const reduceIncomingCallEvent = (
  state: IncomingCallState,
  input: { currentUserId: string; event: IncomingCallEvent; eventId: string; now: number },
): IncomingCallState => {
  const eventId = parseEventId(input.eventId)
  if (eventId === null || (state.lastEventId !== null && eventId <= state.lastEventId)) return state

  const next: IncomingCallState = {
    admittedCalls: new Map(state.admittedCalls),
    incomingEventIds: new Map(state.incomingEventIds),
    calls: new Map(state.calls),
    lastEventId: eventId,
    tombstones: new Map(state.tombstones),
  }
  const { event } = input

  if (event.event === 'call.incoming') {
    const current = next.calls.get(event.data.callId)
    const tombstoneRevision = next.tombstones.get(event.data.callId)
    if (
      Date.parse(event.data.expiresAt) > input.now
      && isNewer(current?.revision, event.data.revision)
      && (tombstoneRevision === undefined || event.data.revision > tombstoneRevision)
    ) {
      next.calls.set(event.data.callId, event.data)
      next.admittedCalls.delete(event.data.callId)
      next.incomingEventIds.set(event.data.callId, input.eventId)
    }
    return next
  }

  if (event.event === 'call.invite.updated') {
    if (event.data.userId === input.currentUserId && terminalInviteStates.has(event.data.state)) {
      const currentTombstone = next.tombstones.get(event.data.callId)
      if (isNewer(currentTombstone, event.data.revision)) {
        next.tombstones.set(event.data.callId, event.data.revision)
        next.calls.delete(event.data.callId)
        next.admittedCalls.delete(event.data.callId)
        next.incomingEventIds.delete(event.data.callId)
      }
    }
    return next
  }

  if (terminalCallStates.has(event.data.status)) {
    const currentTombstone = next.tombstones.get(event.data.callId)
    if (isNewer(currentTombstone, event.data.revision)) {
      next.tombstones.set(event.data.callId, event.data.revision)
      next.calls.delete(event.data.callId)
      next.admittedCalls.delete(event.data.callId)
      next.incomingEventIds.delete(event.data.callId)
    }
  }
  return next
}

/** A read completes the existing event; it never consumes an SSE sequence number again. */
export const admitIncomingCall = (
  state: IncomingCallState, call: CallIncomingEvent, expectedRevision: number, expectedEventId: string, now: number,
): IncomingCallState => {
  const pending = state.calls.get(call.callId)
  if (!pending || pending.channelId !== call.channelId || pending.revision !== expectedRevision
    || state.incomingEventIds.get(call.callId) !== expectedEventId
    || call.revision < expectedRevision || Date.parse(call.expiresAt) <= now
    || (state.tombstones.get(call.callId) ?? -1) >= call.revision) return state
  return { ...state, admittedCalls: new Map(state.admittedCalls).set(call.callId, call) }
}

export const liveIncomingCalls = (state: IncomingCallState, now: number): CallIncomingEvent[] =>
  [...state.calls.values()]
    .filter((call) => Date.parse(call.expiresAt) > now)
    .sort((left, right) => Date.parse(left.expiresAt) - Date.parse(right.expiresAt))
