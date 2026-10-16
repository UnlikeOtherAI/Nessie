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
  revisions: Map<string, number>
  touches: Map<string, number>
  version: number
}

export const initialIncomingCallState = (): IncomingCallState => ({
  calls: new Map(),
  lastEventId: null,
  tombstones: new Map(),
  revisions: new Map(),
  touches: new Map(),
  version: 0,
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
  if (eventId.length > 19 || !/^\d+$/.test(eventId)) return null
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
  input: { currentUserId: string; event: IncomingCallEvent; eventId?: string; now: number },
): IncomingCallState => {
  const eventId = input.eventId === undefined ? null : parseEventId(input.eventId)
  if (input.eventId !== undefined && (eventId === null
    || (state.lastEventId !== null && eventId <= state.lastEventId))) return state
  if (input.event.event === 'call.incoming' && Date.parse(input.event.data.expiresAt) <= input.now
    && !state.calls.has(input.event.data.callId)) {
    // Retained expired rings cannot contribute to current state; do not grow
    // per-call maps for them during cold replay. The real delivered id remains real.
    return { ...state, lastEventId: eventId ?? state.lastEventId }
  }

  const next: IncomingCallState = {
    calls: new Map(state.calls),
    lastEventId: eventId ?? state.lastEventId,
    tombstones: new Map(state.tombstones),
    revisions: new Map(state.revisions),
    touches: new Map(state.touches),
    version: state.version + 1,
  }
  const { event } = input
  next.touches.set(event.data.callId, next.version)
  const knownRevision = next.revisions.get(event.data.callId)
  if (!isNewer(knownRevision, event.data.revision)) return next
  next.revisions.set(event.data.callId, event.data.revision)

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
  } else {
    const current = next.calls.get(event.data.callId)
    if (current) next.calls.set(event.data.callId, { ...current, revision: event.data.revision,
      meetingUri: event.data.meetingUri ?? current.meetingUri })
  }
  return next
}

/** Only a complete successful same-scope current read may reconcile absence. */
export const reconcileIncomingCallSnapshot = (state: IncomingCallState, input: {
  calls: CallIncomingEvent[]; startedVersion: number; currentUserId: string; now: number
  checkedCallIds?: ReadonlySet<string>
}): IncomingCallState => {
  let next = { ...state, calls: new Map(state.calls), tombstones: new Map(state.tombstones) }
  const currentIds = new Set(input.calls.map((call) => call.callId))
  for (const [id, call] of next.calls) {
    if (!currentIds.has(id) && (!input.checkedCallIds || input.checkedCallIds.has(id))
      && (next.touches.get(id) ?? 0) <= input.startedVersion) {
      next.calls.delete(id)
      next.tombstones.set(id, Math.max(next.tombstones.get(id) ?? 0, call.revision))
    }
  }
  for (const call of input.calls) {
    if ((next.touches.get(call.callId) ?? 0) > input.startedVersion) continue
    next = reduceIncomingCallEvent(next, { currentUserId: input.currentUserId, now: input.now,
      event: { event: 'call.incoming', data: call } })
  }
  return next
}

export const liveIncomingCalls = (state: IncomingCallState, now: number): CallIncomingEvent[] =>
  [...state.calls.values()]
    .filter((call) => Date.parse(call.expiresAt) > now)
    .sort((left, right) => Date.parse(left.expiresAt) - Date.parse(right.expiresAt))
