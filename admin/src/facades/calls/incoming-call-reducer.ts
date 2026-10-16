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
  calls: Map<string, CallIncomingEvent>
  lastEventId: bigint | null
  tombstones: Map<string, number>
}

export const initialIncomingCallState = (): IncomingCallState => ({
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
    }
    return next
  }

  if (event.event === 'call.invite.updated') {
    if (event.data.userId === input.currentUserId && terminalInviteStates.has(event.data.state)) {
      const currentTombstone = next.tombstones.get(event.data.callId)
      if (isNewer(currentTombstone, event.data.revision)) {
        next.tombstones.set(event.data.callId, event.data.revision)
        next.calls.delete(event.data.callId)
      }
    }
    return next
  }

  if (terminalCallStates.has(event.data.status)) {
    const currentTombstone = next.tombstones.get(event.data.callId)
    if (isNewer(currentTombstone, event.data.revision)) {
      next.tombstones.set(event.data.callId, event.data.revision)
      next.calls.delete(event.data.callId)
    }
  }
  return next
}

/** Applies current profile data only to the still-live, matching call in memory. */
export const hydrateIncomingCallCaller = (
  state: IncomingCallState,
  input: {
    callId: string
    caller: CallIncomingEvent['caller']
    revision: number
  },
): IncomingCallState => {
  const current = state.calls.get(input.callId)
  const tombstoneRevision = state.tombstones.get(input.callId)
  if (
    !current
    || current.caller.id !== input.caller.id
    || input.revision < current.revision
    || (tombstoneRevision !== undefined && input.revision <= tombstoneRevision)
  ) return state

  const calls = new Map(state.calls)
  calls.set(input.callId, { ...current, caller: input.caller })
  return { ...state, calls }
}

export const liveIncomingCalls = (state: IncomingCallState, now: number): CallIncomingEvent[] =>
  [...state.calls.values()]
    .filter((call) => Date.parse(call.expiresAt) > now)
    .sort((left, right) => Date.parse(left.expiresAt) - Date.parse(right.expiresAt))
